// SPLained audio engine: a thin, real-time-safe layer over RtAudio.
// Each open device is one Stream. The audio callback copies the wanted input channels into a
// lock-free ring and, on the output device, generates the test noise. The noise is also written to
// the ring as one extra channel, sample-aligned with the inputs, so it can serve as the reference.
#include <napi.h>
#include "RtAudio.h"
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

namespace {
constexpr double kPi = 3.14159265358979323846;
constexpr double kMaxRms = 0.25;  // -12 dBFS RMS: leaves room for noise peaks

// White noise, and pink noise from Paul Kellet's filter, both normalised to RMS = 1.
struct Noise {
  uint64_t s0 = 0x9E3779B97F4A7C15ull, s1 = 0xD1B54A32D192ED03ull;
  double b[7] = {0};
  double pinkNorm = 1;
  static constexpr double P[6] = {0.99886, 0.99332, 0.96900, 0.86650, 0.55000, -0.7616};
  static constexpr double G[6] = {0.0555179, 0.0750759, 0.1538520, 0.3104856, 0.5329522, -0.0168980};
  void init() {
    // Exact output power from the impulse response, so the level shown is the level sent.
    double st[6] = {0}, b6 = 0, e = 0;
    for (int n = 0; n < 40000; n++) {
      double x = n == 0 ? 1.0 : 0.0, y = b6 + x * 0.5362;
      for (int i = 0; i < 6; i++) { st[i] = P[i] * st[i] + G[i] * x; y += st[i]; }
      b6 = x * 0.115926;
      e += y * y;
    }
    pinkNorm = 1.0 / std::sqrt(e);
  }
  double white() {
    uint64_t x = s0, y = s1;
    s0 = y; x ^= x << 23; s1 = x ^ y ^ (x >> 17) ^ (y >> 26);
    double u = double((s1 + y) >> 11) * (1.0 / 9007199254740992.0);
    return (u * 2.0 - 1.0) * 1.7320508075688772;
  }
  double pink() {
    double x = white(), y = b[6] + x * 0.5362;
    for (int i = 0; i < 6; i++) { b[i] = P[i] * b[i] + G[i] * x; y += b[i]; }
    b[6] = x * 0.115926;
    return y * pinkNorm;
  }
};

struct Stream {
  std::unique_ptr<RtAudio> rt;
  unsigned nIn = 0, nOut = 0, rate = 0, frames = 0;
  std::vector<unsigned> pick;           // input channels copied to the ring
  unsigned width = 0;                   // ring channels = pick + (nOut ? 1 : 0)
  std::vector<float> ring;
  uint64_t cap = 0;                     // frames, power of two
  std::atomic<uint64_t> w{0}, r{0}, dropped{0};
  std::vector<std::atomic<float>> peaks;
  std::vector<std::atomic<bool>> outMask;
  std::atomic<int> genType{0};          // 0 off, 1 pink, 2 white
  std::atomic<double> genRms{0};
  std::atomic<bool> dead{false};
  std::mutex errLock; std::string err;
  Noise noise; double env = 0, level = 0; int lastType = 1;

  Stream(unsigned in, unsigned out) : nIn(in), nOut(out), peaks(in), outMask(out) {
    for (auto& p : peaks) p = 0;
    for (auto& m : outMask) m = false;
    noise.init();
  }

  static int cb(void* o, void* i, unsigned n, double, RtAudioStreamStatus st, void* u) {
    return static_cast<Stream*>(u)->run(static_cast<float*>(o), static_cast<const float*>(i), n, st);
  }

  int run(float* out, const float* in, unsigned n, RtAudioStreamStatus st) {
    if (st) dropped.fetch_add(1, std::memory_order_relaxed);
    uint64_t wp = w.load(std::memory_order_relaxed);
    bool room = cap - (wp - r.load(std::memory_order_acquire)) >= n;
    if (!room) dropped.fetch_add(1, std::memory_order_relaxed);
    int type = genType.load(std::memory_order_relaxed);
    double target = type ? 1.0 : 0.0, want = std::min(genRms.load(std::memory_order_relaxed), kMaxRms);
    if (type) lastType = type;
    if (env == 0) level = want;
    // Fade in over 1 s to protect the PA, and out over 60 ms so stop means stop.
    const double up = 1.0 / rate, down = 1.0 / (0.06 * rate), glide = 1.0 - std::exp(-1.0 / (0.05 * rate));
    for (unsigned f = 0; f < n; f++) {
      float* slot = room ? &ring[((wp + f) & (cap - 1)) * width] : nullptr;
      if (in) {
        const float* fr = in + size_t(f) * nIn;
        if (slot) for (size_t c = 0; c < pick.size(); c++) slot[c] = fr[pick[c]];
      } else if (slot) for (size_t c = 0; c < pick.size(); c++) slot[c] = 0;
      if (nOut) {
        env = target > env ? std::min(target, env + up) : std::max(target, env - down);
        level += (want - level) * glide;
        float s = 0;
        if (env > 0) {
          double v = (lastType == 2 ? noise.white() : noise.pink()) * level * env * env;
          s = float(std::clamp(v, -0.99, 0.99));
        }
        if (out) for (unsigned c = 0; c < nOut; c++)
          out[size_t(f) * nOut + c] = outMask[c].load(std::memory_order_relaxed) ? s : 0.f;
        if (slot) slot[pick.size()] = s;
      }
    }
    if (in) for (unsigned c = 0; c < nIn; c++) {
      float m = 0;
      for (unsigned f = 0; f < n; f++) m = std::max(m, std::fabs(in[size_t(f) * nIn + c]));
      if (m > peaks[c].load(std::memory_order_relaxed)) peaks[c].store(m, std::memory_order_relaxed);
    }
    if (room) w.store(wp + n, std::memory_order_release);
    return 0;
  }
};

RtAudio::Api apiFrom(const std::string& s) { return RtAudio::getCompiledApiByName(s); }

class Handle : public Napi::ObjectWrap<Handle> {
 public:
  static Napi::Function Init(Napi::Env env) {
    return DefineClass(env, "Stream", {
      InstanceMethod("read", &Handle::Read), InstanceMethod("peaks", &Handle::Peaks),
      InstanceMethod("generator", &Handle::Generator), InstanceMethod("status", &Handle::Status),
      InstanceMethod("close", &Handle::Close)});
  }
  // new Stream({api, name, inputs, outputs, pick: number[], outMask: number[]})
  explicit Handle(const Napi::CallbackInfo& info) : Napi::ObjectWrap<Handle>(info) {
    auto env = info.Env();
    auto o = info[0].As<Napi::Object>();
    std::string api = o.Get("api").ToString(), name = o.Get("name").ToString();
    unsigned nIn = o.Get("inputs").ToNumber().Uint32Value(), nOut = o.Get("outputs").ToNumber().Uint32Value();
    auto s = std::make_unique<Stream>(nIn, nOut);
    auto pk = o.Get("pick").As<Napi::Array>();
    for (uint32_t i = 0; i < pk.Length(); i++) {
      unsigned c = pk.Get(i).ToNumber().Uint32Value();
      if (c >= nIn) throw Napi::Error::New(env, "That channel doesn't exist on " + name + ".");
      s->pick.push_back(c);
    }
    auto om = o.Get("outMask").As<Napi::Array>();
    for (uint32_t i = 0; i < om.Length(); i++) {
      unsigned c = om.Get(i).ToNumber().Uint32Value();
      if (c < nOut) s->outMask[c] = true;
    }
    Stream* raw = s.get();
    s->rt = std::make_unique<RtAudio>(apiFrom(api), [raw](RtAudioErrorType t, const std::string& m) {
      if (t == RTAUDIO_WARNING) return;
      { std::lock_guard<std::mutex> g(raw->errLock); raw->err = m; }
      if (t == RTAUDIO_DEVICE_DISCONNECT) raw->dead = true;
    });
    unsigned id = 0; RtAudio::DeviceInfo d;
    for (unsigned i : s->rt->getDeviceIds()) {
      auto x = s->rt->getDeviceInfo(i);
      if (x.name == name && x.inputChannels >= nIn && x.outputChannels >= nOut) { id = i; d = x; break; }
    }
    if (!id) throw Napi::Error::New(env, name + " isn't connected.");
    s->rate = d.currentSampleRate ? d.currentSampleRate : d.preferredSampleRate;
    s->frames = 512;
    s->width = unsigned(s->pick.size()) + (nOut ? 1 : 0);
    s->cap = 1; while (s->cap < uint64_t(s->rate) * 2) s->cap <<= 1;
    s->ring.assign(size_t(s->cap) * std::max(1u, s->width), 0.f);
    RtAudio::StreamParameters ip, op;
    ip.deviceId = op.deviceId = id; ip.nChannels = nIn; op.nChannels = nOut;
    RtAudio::StreamOptions opt; opt.streamName = "SPLained";
    auto fail = [&] {
      std::string e = s->rt->getErrorText();
      throw Napi::Error::New(env, "Couldn't open " + name + (e.empty() ? "." : ": " + e));
    };
    if (s->rt->openStream(nOut ? &op : nullptr, nIn ? &ip : nullptr, RTAUDIO_FLOAT32, s->rate, &s->frames,
                          &Stream::cb, raw, &opt) != RTAUDIO_NO_ERROR) fail();
    s->rate = s->rt->getStreamSampleRate();
    if (s->rt->startStream() != RTAUDIO_NO_ERROR) fail();
    s_ = std::move(s);
  }
  ~Handle() override { shut(); }

 private:
  std::unique_ptr<Stream> s_;
  void shut() {
    if (!s_) return;
    if (s_->rt->isStreamRunning()) s_->rt->abortStream();
    if (s_->rt->isStreamOpen()) s_->rt->closeStream();
    s_.reset();
  }
  // One Float32Array per ring channel: picked inputs in order, then the noise reference if there is an output.
  Napi::Value Read(const Napi::CallbackInfo& info) {
    auto env = info.Env(); auto arr = Napi::Array::New(env);
    if (!s_) return arr;
    uint64_t rp = s_->r.load(std::memory_order_relaxed), n = s_->w.load(std::memory_order_acquire) - rp;
    for (unsigned c = 0; c < s_->width; c++) {
      auto a = Napi::Float32Array::New(env, size_t(n)); float* p = a.Data();
      for (uint64_t f = 0; f < n; f++) p[f] = s_->ring[((rp + f) & (s_->cap - 1)) * s_->width + c];
      arr.Set(c, a);
    }
    s_->r.store(rp + n, std::memory_order_release);
    return arr;
  }
  Napi::Value Peaks(const Napi::CallbackInfo& info) {
    auto a = Napi::Float32Array::New(info.Env(), s_ ? s_->nIn : 0);
    if (s_) for (unsigned c = 0; c < s_->nIn; c++) a[c] = s_->peaks[c].exchange(0.f);
    return a;
  }
  Napi::Value Generator(const Napi::CallbackInfo& info) {  // (type, rms)
    if (!s_) return info.Env().Undefined();
    s_->genRms = std::clamp(info[1].ToNumber().DoubleValue(), 0.0, kMaxRms);
    s_->genType = info[0].ToNumber().Int32Value();
    return info.Env().Undefined();
  }
  Napi::Value Status(const Napi::CallbackInfo& info) {
    auto o = Napi::Object::New(info.Env());
    if (!s_) return o;
    o.Set("sampleRate", s_->rate); o.Set("dropped", double(s_->dropped.load()));
    o.Set("dead", s_->dead.load());
    std::lock_guard<std::mutex> g(s_->errLock); o.Set("error", s_->err);
    return o;
  }
  Napi::Value Close(const Napi::CallbackInfo& info) { shut(); return info.Env().Undefined(); }
};

Napi::Value Devices(const Napi::CallbackInfo& info) {
  auto env = info.Env(); auto out = Napi::Array::New(env); uint32_t k = 0;
  std::vector<RtAudio::Api> apis; RtAudio::getCompiledApi(apis);
  for (auto api : apis) {
    if (api == RtAudio::RTAUDIO_DUMMY) continue;
    RtAudio rt(api, [](RtAudioErrorType, const std::string&) {});
    unsigned di = rt.getDefaultInputDevice(), dout = rt.getDefaultOutputDevice();
    for (unsigned id : rt.getDeviceIds()) {
      auto d = rt.getDeviceInfo(id);
      if (!d.inputChannels && !d.outputChannels) continue;
      auto o = Napi::Object::New(env);
      o.Set("api", RtAudio::getApiName(api)); o.Set("apiLabel", RtAudio::getApiDisplayName(api));
      o.Set("name", d.name); o.Set("inputs", d.inputChannels); o.Set("outputs", d.outputChannels);
      o.Set("sampleRate", d.currentSampleRate ? d.currentSampleRate : d.preferredSampleRate);
      o.Set("defaultInput", id == di); o.Set("defaultOutput", id == dout);
      out.Set(k++, o);
    }
  }
  return out;
}

Napi::Object InitAll(Napi::Env env, Napi::Object exports) {
  exports.Set("Stream", Handle::Init(env));
  exports.Set("devices", Napi::Function::New(env, Devices));
  return exports;
}
}  // namespace
NODE_API_MODULE(splained_audio, InitAll)
