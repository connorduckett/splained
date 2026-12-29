{
  "targets": [{
    "target_name": "splained_audio",
    "sources": ["native/engine.cpp", "native/vendor/rtaudio/RtAudio.cpp"],
    "include_dirs": ["node_modules/node-addon-api", "native/vendor/rtaudio", "native/vendor/rtaudio/include"],
    "defines": ["NAPI_VERSION=8", "NODE_ADDON_API_CPP_EXCEPTIONS"],
    "conditions": [
      ["OS=='mac'", {
        "defines": ["__MACOSX_CORE__"],
        "xcode_settings": {
          "GCC_ENABLE_CPP_EXCEPTIONS": "YES", "GCC_ENABLE_CPP_RTTI": "YES",
          "CLANG_CXX_LANGUAGE_STANDARD": "c++20", "MACOSX_DEPLOYMENT_TARGET": "13.0"
        },
        "link_settings": {"libraries": ["-framework CoreAudio", "-framework CoreFoundation"]}
      }],
      ["OS=='win'", {
        "defines": ["__WINDOWS_WASAPI__", "__WINDOWS_ASIO__", "NOMINMAX"],
        "sources": [
          "native/vendor/rtaudio/include/asio.cpp", "native/vendor/rtaudio/include/asiodrivers.cpp",
          "native/vendor/rtaudio/include/asiolist.cpp", "native/vendor/rtaudio/include/iasiothiscallresolver.cpp"
        ],
        "libraries": ["ole32.lib", "ksuser.lib", "mfplat.lib", "mfuuid.lib", "wmcodecdspuuid.lib", "winmm.lib", "user32.lib", "advapi32.lib"],
        "msvs_settings": {"VCCLCompilerTool": {"ExceptionHandling": 1, "AdditionalOptions": ["/std:c++20"]}}
      }]
    ]
  }]
}
