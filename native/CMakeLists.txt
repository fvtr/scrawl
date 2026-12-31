# Builds scrawlcam.dll: the vendored softcam fork (DirectShow virtual camera).
# Build once per architecture: -A x64 for the app and 64-bit consumers,
# -A Win32 for 32-bit consumers.
cmake_minimum_required(VERSION 3.20)
project(scrawlcam CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
# Static CRT: the DLL is loaded into other apps (Discord), which may not ship
# the VC++ runtime we were built against.
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

set(SC ${CMAKE_CURRENT_SOURCE_DIR}/softcam)

add_library(baseclasses STATIC
  ${SC}/baseclasses/amfilter.cpp
  ${SC}/baseclasses/amvideo.cpp
  ${SC}/baseclasses/combase.cpp
  ${SC}/baseclasses/dllentry.cpp
  ${SC}/baseclasses/dllsetup.cpp
  ${SC}/baseclasses/mtype.cpp
  ${SC}/baseclasses/source.cpp
  ${SC}/baseclasses/winutil.cpp
  ${SC}/baseclasses/wxdebug.cpp
  ${SC}/baseclasses/wxlist.cpp
  ${SC}/baseclasses/wxutil.cpp)
target_include_directories(baseclasses PUBLIC ${SC}/baseclasses)
target_compile_definitions(baseclasses PUBLIC WIN32 UNICODE _UNICODE _CRT_SECURE_NO_WARNINGS)

add_library(softcamcore STATIC
  ${SC}/softcamcore/DShowSoftcam.cpp
  ${SC}/softcamcore/FrameBuffer.cpp
  ${SC}/softcamcore/Misc.cpp
  ${SC}/softcamcore/SenderAPI.cpp
  ${SC}/softcamcore/Watchdog.cpp)
target_include_directories(softcamcore PUBLIC ${SC} ${SC}/softcamcore)
target_link_libraries(softcamcore PUBLIC baseclasses)

add_library(scrawlcam SHARED
  ${SC}/softcam/softcam.cpp
  ${SC}/softcam/softcam.def)
target_include_directories(scrawlcam PRIVATE ${SC}/softcam)
target_link_libraries(scrawlcam PRIVATE softcamcore
  strmiids winmm ole32 oleaut32 uuid user32 gdi32 advapi32)

# Native test sender for CI: sends a known pattern through the RGBA path.
add_executable(camtest ${CMAKE_CURRENT_SOURCE_DIR}/camtest.cpp)
target_include_directories(camtest PRIVATE ${SC}/softcam)
target_link_libraries(camtest PRIVATE scrawlcam)
