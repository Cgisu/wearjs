cmake_minimum_required(VERSION 3.22.1)
project(wearjs C)

# libwearjs.so: the vendored QuickJS (quickjs/, as released), the shim the
# watchOS shell compiles as well (shim/), and the JNI layer (wear_jni.c).
# quickjs.c is compiled through shim/WearQuickJS.c, which includes it.
set(QJS ${CMAKE_CURRENT_SOURCE_DIR}/quickjs)
set(SHIM ${CMAKE_CURRENT_SOURCE_DIR}/shim)
file(READ ${QJS}/VERSION QJS_VERSION)
string(STRIP "${QJS_VERSION}" QJS_VERSION)

add_library(wearjs SHARED
  ${QJS}/cutils.c
  ${QJS}/dtoa.c
  ${QJS}/libregexp.c
  ${QJS}/libunicode.c
  ${SHIM}/WearQuickJS.c
  ${SHIM}/WearShim.c
  ${CMAKE_CURRENT_SOURCE_DIR}/wear_jni.c)
target_include_directories(wearjs PRIVATE ${QJS} ${SHIM})
# The definitions of the watchOS build. The measure variant adds WEAR_MEASURE
# (app/build.gradle), which the engine's memory reading needs.
target_compile_definitions(wearjs PRIVATE CONFIG_VERSION="${QJS_VERSION}" _GNU_SOURCE)
# Optimised for size in every variant, as the watchOS release build compiles
# C; only the JNI functions are exported, and unused code is dropped.
target_compile_options(wearjs PRIVATE -Os -ffunction-sections -fdata-sections
  -fvisibility=hidden -Wno-sign-compare -Wno-unused-parameter -Wno-implicit-fallthrough)
target_link_options(wearjs PRIVATE -Wl,--gc-sections -Wl,--exclude-libs,ALL)
target_link_libraries(wearjs PRIVATE m)
