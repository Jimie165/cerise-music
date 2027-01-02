cmake_minimum_required(VERSION 3.28)

# Before project(), which reads it.
set(CMAKE_OSX_DEPLOYMENT_TARGET "14.0" CACHE STRING "Oldest supported macOS")
project(CeriseMusicCore VERSION 0.1.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)
set(CMAKE_CXX_SCAN_FOR_MODULES OFF)
if(APPLE)
  enable_language(OBJCXX)
  set(CMAKE_OBJCXX_STANDARD 23)
  set(CMAKE_OBJCXX_STANDARD_REQUIRED ON)
  set(CMAKE_OBJCXX_EXTENSIONS OFF)
  # The FFmpeg libraries are copied beside the executables.
  set(CMAKE_BUILD_WITH_INSTALL_RPATH ON)
  set(CMAKE_INSTALL_RPATH "@loader_path")
endif()
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

option(CERISE_ENABLE_CLANG_TIDY "Run clang-tidy when compiling project targets" ON)
option(CERISE_ENABLE_ASAN "Enable runtime memory error detection" OFF)

if(CERISE_ENABLE_CLANG_TIDY)
  if(DEFINED ENV{CLANG_TIDY})
    find_program(CERISE_CLANG_TIDY NAMES "$ENV{CLANG_TIDY}" REQUIRED)
  else()
    find_program(CERISE_CLANG_TIDY NAMES clang-tidy REQUIRED)
  endif()
endif()

add_library(cerise_core_options INTERFACE)
target_compile_features(cerise_core_options INTERFACE cxx_std_23)

if(MSVC)
  set(CMAKE_CL_SHOWINCLUDES_PREFIX "Note: including file: ")
  if(DEFINED ENV{CERISE_MSVC_INCLUDE_PREFIX})
    set(CMAKE_CL_SHOWINCLUDES_PREFIX "$ENV{CERISE_MSVC_INCLUDE_PREFIX}")
  endif()
  target_compile_options(cerise_core_options INTERFACE
    /W4 /WX /permissive- /utf-8 /Zc:__cplusplus /sdl /w15038)
else()
  target_compile_options(cerise_core_options INTERFACE
    -Wall -Wextra -Wpedantic -Werror -Wconversion -Wsign-conversion -Wshadow)
  if(APPLE)
    # std::jthread and std::stop_token. Both are header-only, so nothing extra is linked.
    target_compile_options(cerise_core_options INTERFACE -fexperimental-library
      $<$<COMPILE_LANGUAGE:OBJCXX>:-fobjc-arc>)
  endif()
endif()

if(CERISE_ENABLE_ASAN)
  if(MSVC)
    # MSVC ASan cannot be combined with /RTC or incremental linking.
    string(REGEX REPLACE "/RTC[1su]+" "" CMAKE_CXX_FLAGS_DEBUG "${CMAKE_CXX_FLAGS_DEBUG}")
    target_compile_options(cerise_core_options INTERFACE /fsanitize=address)
    target_link_options(cerise_core_options INTERFACE /INCREMENTAL:NO)
  elseif(CMAKE_CXX_COMPILER_ID MATCHES "GNU|Clang")
    target_compile_options(cerise_core_options INTERFACE
      -fsanitize=address,undefined -fno-omit-frame-pointer)
    target_link_options(cerise_core_options INTERFACE -fsanitize=address,undefined)
  else()
    message(FATAL_ERROR "Sanitizers are not configured for this compiler")
  endif()
endif()

# Apply to project-owned targets, keeping third-party targets' flags independent.
function(cerise_configure_target target)
  target_link_libraries(${target} PRIVATE cerise_core_options)
  if(CERISE_ENABLE_CLANG_TIDY)
    set_property(TARGET ${target} PROPERTY CXX_CLANG_TIDY
      "${CERISE_CLANG_TIDY};--config-file=${CMAKE_CURRENT_FUNCTION_LIST_DIR}/../.clang-tidy")
    if(MSVC)
      set_property(TARGET ${target} APPEND PROPERTY CXX_CLANG_TIDY "--extra-arg=/EHsc")
    endif()
  endif()
endfunction()

set(CERISE_DEPS "${CMAKE_CURRENT_SOURCE_DIR}/../build/deps")
if(NOT EXISTS "${CERISE_DEPS}/miniaudio.h")
  message(FATAL_ERROR "Run pnpm native:deps before configuring")
endif()
add_library(cerise_sqlite STATIC "${CERISE_DEPS}/sqlite/sqlite-amalgamation-3550000/sqlite3.c")
target_compile_definitions(cerise_sqlite PRIVATE SQLITE_THREADSAFE=1 SQLITE_DQS=0 SQLITE_ENABLE_MATH_FUNCTIONS)
target_include_directories(cerise_sqlite SYSTEM PUBLIC "${CERISE_DEPS}/sqlite/sqlite-amalgamation-3550000")
add_library(cerise_audio_device STATIC "${CERISE_DEPS}/miniaudio.c")
target_include_directories(cerise_audio_device SYSTEM PUBLIC "${CERISE_DEPS}")
if(WIN32)
  set(FFMPEG_DIR "${CERISE_DEPS}/ffmpeg-9.1-full_build-shared")
  set(FFMPEG_LIBRARY "${FFMPEG_DIR}/lib/@.lib")
  set(FFMPEG_RUNTIME "${FFMPEG_DIR}/bin/@-#.dll")
elseif(APPLE)
  target_compile_definitions(cerise_audio_device PUBLIC MA_NO_RUNTIME_LINKING)
  target_link_libraries(cerise_audio_device PUBLIC
    "-framework CoreFoundation" "-framework CoreAudio" "-framework AudioToolbox")
  set(FFMPEG_DIR "${CERISE_DEPS}/ffmpeg-9.1-macos")
  set(FFMPEG_LIBRARY "${FFMPEG_DIR}/lib/lib@.dylib")
  set(FFMPEG_RUNTIME "${FFMPEG_DIR}/lib/lib@.#.dylib")
endif()

# Decoding sources shared by the core, the audio tests and the analysis tool.
add_library(cerise_decoding STATIC src/core/ffmpeg.cpp src/audio/audio_decoder.cpp src/audio/prepared_audio.cpp)
target_include_directories(cerise_decoding PUBLIC src)
target_include_directories(cerise_decoding SYSTEM PUBLIC "${FFMPEG_DIR}/include" "${CERISE_DEPS}")
foreach(lib avformat avcodec avutil swresample)
  string(REPLACE "@" ${lib} library "${FFMPEG_LIBRARY}")
  target_link_libraries(cerise_decoding PUBLIC "${library}")
endforeach()
if(WIN32)
  target_compile_definitions(cerise_decoding PUBLIC NOMINMAX)
endif()
cerise_configure_target(cerise_decoding)

add_executable(cerise-core
  src/app/server.cpp
  src/audio/player.cpp src/audio/pulse_analysis.cpp src/audio/tempo_processor.cpp src/audio/spatial_pulse.cpp src/audio/volume_balance.cpp
  src/library/library.cpp src/library/media.cpp src/library/synced_lyrics.cpp)
string(REPLACE "@" avfilter library "${FFMPEG_LIBRARY}")
target_link_libraries(cerise-core PRIVATE cerise_decoding cerise_sqlite cerise_audio_device "${library}")
foreach(versioned avformat-63 avcodec-63 avutil-61 swresample-7 avfilter-12 swscale-10)
  string(REGEX MATCH "^(.+)-(.+)$" _ ${versioned})
  string(REPLACE "@" ${CMAKE_MATCH_1} runtime "${FFMPEG_RUNTIME}")
  string(REPLACE "#" ${CMAKE_MATCH_2} runtime "${runtime}")
  add_custom_command(TARGET cerise-core POST_BUILD COMMAND ${CMAKE_COMMAND} -E copy_if_different
    "${runtime}" "$<TARGET_FILE_DIR:cerise-core>")
endforeach()
target_compile_definitions(cerise-core PRIVATE MA_NO_DECODING MA_NO_ENCODING MA_NO_ENGINE MA_NO_RESOURCE_MANAGER)
if(WIN32)
  enable_language(RC)
  target_sources(cerise-core PRIVATE
    src/platform/windows/main.cpp src/platform/windows/artwork.cpp src/platform/windows/audio_output.cpp
    src/platform/windows/headphone_output.cpp src/platform/windows/spatial_playback.cpp
    src/platform/windows/system.cpp src/platform/windows/system_media.cpp src/platform/windows/text.cpp
    src/platform/windows/app_icon.rc)
  target_include_directories(cerise-core PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/../resources")
  set_property(SOURCE src/platform/windows/app_icon.rc APPEND PROPERTY OBJECT_DEPENDS
    "${CMAKE_CURRENT_SOURCE_DIR}/../resources/icon.ico")
  target_link_libraries(cerise-core PRIVATE ole32 uuid winmm avrt windowsapp shcore shell32 shlwapi windowscodecs)
elseif(APPLE)
  target_sources(cerise-core PRIVATE
    src/platform/macos/main.mm src/platform/macos/artwork.mm src/platform/macos/audio_output.cpp
    src/platform/macos/spatial_audio.cpp src/platform/macos/system.mm
    src/platform/macos/system_media.mm src/platform/macos/text.mm)
  target_link_libraries(cerise-core PRIVATE
    "-framework AppKit" "-framework Foundation" "-framework ImageIO" "-framework CoreGraphics"
    "-framework MediaPlayer" "-framework UniformTypeIdentifiers")
  set(info_plist "${CMAKE_CURRENT_SOURCE_DIR}/src/platform/macos/Info.plist")
  target_link_options(cerise-core PRIVATE "LINKER:-sectcreate,__TEXT,__info_plist,${info_plist}")
  set_property(TARGET cerise-core APPEND PROPERTY LINK_DEPENDS "${info_plist}")
endif()
cerise_configure_target(cerise-core)

add_executable(cerise-audio-tests tests/audio_pipeline.test.cpp)
target_link_libraries(cerise-audio-tests PRIVATE cerise_decoding)
cerise_configure_target(cerise-audio-tests)

# AutoMix analysis runs on DirectML only.
if(NOT WIN32)
  return()
endif()
set(ORT_DIR "${CERISE_DEPS}/onnxruntime-directml-1.24.4")
set(ORT_BIN "${ORT_DIR}/runtimes/win-x64/native")
set(DML_DIR "${CERISE_DEPS}/directml-1.15.4")
add_executable(cerise-analyze tools/automix_analysis.cpp)
target_include_directories(cerise-analyze SYSTEM PRIVATE "${ORT_DIR}/build/native/include" "${DML_DIR}/include")
target_link_libraries(cerise-analyze PRIVATE cerise_decoding "${ORT_BIN}/onnxruntime.lib" gdi32 dwmapi)
foreach(dll "${ORT_BIN}/onnxruntime.dll" "${ORT_BIN}/onnxruntime_providers_shared.dll" "${DML_DIR}/bin/x64-win/DirectML.dll")
  add_custom_command(TARGET cerise-analyze POST_BUILD COMMAND ${CMAKE_COMMAND} -E copy_if_different
    "${dll}" "$<TARGET_FILE_DIR:cerise-analyze>")
endforeach()
cerise_configure_target(cerise-analyze)
