cmake_minimum_required(VERSION 3.22.1)
project("nasgamelobby")

set(LIBNODE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../libnode")

add_library(libnode SHARED IMPORTED)
set_target_properties(libnode PROPERTIES
    IMPORTED_LOCATION "${LIBNODE_DIR}/bin/${ANDROID_ABI}/libnode.so"
)

add_library(native-lib SHARED native-lib.cpp)

target_include_directories(native-lib PRIVATE
    "${LIBNODE_DIR}/include/node"
)

find_library(log-lib log)

target_link_libraries(native-lib
    libnode
    ${log-lib}
)
