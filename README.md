# SPLained

An SPL meter, multi-input RTA and system response analyzer for Mac and Windows.

![SPLained showing a mic and console cue on the spectrum, with the heat map and system response below](docs/screenshot.png)

*Screenshot uses the built-in simulated rig.*

## Download

Get the newest version from [Releases](https://github.com/connorduckett/splained/releases/latest):

| Computer | File |
|---|---|
| Mac with Apple silicon | `SPLained-mac-arm64.zip` |
| Mac with Intel | `SPLained-mac-x64.zip` |
| Windows 10 or 11 | `SPLained-Setup.exe` |

SPLained isn't signed with a paid developer certificate, so the first open needs an extra step.

- **Mac:** unzip, drag SPLained to Applications and open it. When macOS blocks it, go to System Settings > Privacy & Security and choose Open Anyway. Then allow the microphone.
- **Windows:** if SmartScreen appears, choose More info, then Run anyway.

After that, update from **Settings > Updates**. SPLained downloads the new version, checks it, replaces itself and reopens. macOS may ask for the microphone again after an update.

## Set up

1. **Inputs.** Add the measurement mic, then the console cue or any other feed. The channel buttons show live signal, so tap the mic to find it.
2. **Noise output.** Choose where pink and white noise plays.
3. **Calibration.** Fit a 94, 104 or 114 dB, 1 kHz calibrator and press Calibrate. No calibrator? Choose **Type in the SPL**, play something steady (pink noise at 75 dB or more matches best), and enter what another meter reads beside the mic; it will only be as accurate as that reading. Redo it whenever the preamp gain changes. You can also load the mic's correction file (frequency and dB columns); it applies to the graphs, not the SPL number.

With Dante, use Dante Virtual Soundcard for the mic, cue and noise so everything shares one clock. On Windows, set DVS to ASIO mode and pick the ASIO device. Mixed devices work too: SPLained measures the clock drift between them and follows it.

## Measure

The buttons at the top show or hide each graph, in any combination. Drag across a graph to zoom in, or drag down to zoom the level. Pinch and sideways scroll work too, and a double-click zooms back out. **Pause** (or P) freezes the graphs while SPL keeps running.

- **Level:** A weighting, C weighting or both at once, for one mic or several. With more than one mic, the buttons at the top of the panel pick which ones show. Each has Fast or Slow, Leq and C-weighted peak. Once the mic is calibrated the number is green, turns yellow at 85 and red at 93. Press **Max** beside it to restart the highest reading. **Detach SPL** (or E, which also brings it back) puts the number in its own window, which can float over everything else with a see-through background (Settings > SPL window).
- **Spectrum:** every input on one graph, from 1 octave to 1/24 octave. Calibrated mics read dB SPL and line inputs read dBFS, with 120 dB SPL lined up to 0 dBFS. Use Shift to line traces up. **Peak hold** keeps the highest level each band has reached.
- **Heat map:** one input's spectrum over the last 10 to 60 seconds, newest at the top. It lines up with the spectrum above it.
- **Response:** compares what was sent with what the mic heard. Orange is a buildup and blue is a hole, relative to the average level. The dashed line is coherence: where it drops, reflections or noise are in the way and the curve there shouldn't be trusted. Save traces to compare mic positions or changes.
  - **Averaging the room:** save a trace at each mic spot, tick the ones you want and press Average. Spots are level-matched first, and the shading then judges the average.
  - **Target:** judge against flat, a house curve set with Lows and Highs, or a text file with frequency and dB columns.

Noise always starts off, fades in over one second and is limited to -12 dBFS. **Esc stops it.** Start with the console fader down.

SPLained is accurate to the calibrator and mic you use, but it isn't a certified sound level meter.

## Develop

```sh
npm install
npm run native     # builds the audio engine; needs Xcode Command Line Tools or Visual Studio C++
npm start          # real devices
npm run demo       # simulated rig, no hardware needed
npm test           # measurement math against known answers
npm run test:app   # drives the real app on the simulated rig
```

To publish a version, commit your work, then run `scripts/release.sh 1.1.0 "What changed"`. GitHub Actions builds and tests all three downloads and publishes the release.

- `native/` C++ audio engine on [RtAudio](https://github.com/thestk/rtaudio) (Core Audio, WASAPI, ASIO)
- `src/dsp/` measurement math
- `src/engine/` the audio process
- `src/main/` app window, settings file and updater
- `src/ui/` interface

RtAudio is used under its own [license](native/vendor/rtaudio/LICENSE). ASIO is a trademark and software of Steinberg Media Technologies GmbH.
