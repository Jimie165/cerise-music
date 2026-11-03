cmake_minimum_required(VERSION 3.28)

project(CeriseMusicCore VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

option(CERISE_ENABLE_CLANG_TIDY "Run clang-tidy when compiling project targets" ON)
option(CERISE_ENABLE_ASAN "Enable runtime memory error detection" OFF)

if(CERISE_ENABLE_CLANG_TIDY)
  if(DEFINED ENV{CLANG_TIDY})
    find_program(CERISE_CLANG_TIDY NAMES "$ENV{CLANG_TIDY}" REQUIRED)
  else()
    find_program(CERISE_CLANG_TIDY NAMES clang-tidy
      HINTS "$ENV{VSINSTALLDIR}/VC/Tools/Llvm/x64/bin" REQUIRED)
  endif()
endif()

add_library(cerise_core_options INTERFACE)
target_compile_features(cerise_core_options INTERFACE cxx_std_23)

if(MSVC)
  target_compile_options(cerise_core_options INTERFACE
    /W4 /WX /permissive- /utf-8 /Zc:__cplusplus /sdl /w15038)
else()
  target_compile_options(cerise_core_options INTERFACE
    -Wall -Wextra -Wpedantic -Werror -Wconversion -Wsign-conversion -Wshadow)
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

add_executable(cerise-core probe.cpp)
set_property(TARGET cerise-core PROPERTY CXX_SCAN_FOR_MODULES OFF)
if(MSVC)
  set_property(TARGET cerise-core PROPERTY MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()
cerise_configure_target(cerise-core)
