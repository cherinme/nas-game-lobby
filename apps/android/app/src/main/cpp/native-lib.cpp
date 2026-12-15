#include <jni.h>
#include <string.h>
#include <stdlib.h>
#include <pthread.h>
#include <unistd.h>
#include <android/log.h>
#include "node.h"

#define LOG_TAG "NASGameLobbyNode"

static int pipe_stdout[2];
static int pipe_stderr[2];
static pthread_t thread_stdout;
static pthread_t thread_stderr;

static void* thread_stdout_func(void*) {
    ssize_t redirect_size;
    char buf[2048];
    while ((redirect_size = read(pipe_stdout[0], buf, sizeof(buf) - 1)) > 0) {
        if (buf[redirect_size - 1] == '\n') --redirect_size;
        buf[redirect_size] = 0;
        __android_log_write(ANDROID_LOG_INFO, LOG_TAG, buf);
    }
    return nullptr;
}

static void* thread_stderr_func(void*) {
    ssize_t redirect_size;
    char buf[2048];
    while ((redirect_size = read(pipe_stderr[0], buf, sizeof(buf) - 1)) > 0) {
        if (buf[redirect_size - 1] == '\n') --redirect_size;
        buf[redirect_size] = 0;
        __android_log_write(ANDROID_LOG_ERROR, LOG_TAG, buf);
    }
    return nullptr;
}

static void start_redirecting_stdout_stderr() {
    setvbuf(stdout, nullptr, _IONBF, 0);
    if (pipe(pipe_stdout) == 0) {
        dup2(pipe_stdout[1], STDOUT_FILENO);
        pthread_create(&thread_stdout, nullptr, thread_stdout_func, nullptr);
        pthread_detach(thread_stdout);
    }

    setvbuf(stderr, nullptr, _IONBF, 0);
    if (pipe(pipe_stderr) == 0) {
        dup2(pipe_stderr[1], STDERR_FILENO);
        pthread_create(&thread_stderr, nullptr, thread_stderr_func, nullptr);
        pthread_detach(thread_stderr);
    }
}

extern "C" JNIEXPORT jint JNICALL
Java_com_nasgamelobby_app_NodeBridge_startNodeWithArguments(
        JNIEnv* env,
        jobject /* this */,
        jobjectArray arguments) {
    jsize argument_count = env->GetArrayLength(arguments);
    if (argument_count <= 0) {
        return -1;
    }

    // libuv's uv_setup_args requires argv strings to be stored contiguously in memory
    size_t c_arguments_size = 0;
    for (jsize i = 0; i < argument_count; i++) {
        auto jstr = (jstring) env->GetObjectArrayElement(arguments, i);
        const char* utf = env->GetStringUTFChars(jstr, nullptr);
        c_arguments_size += strlen(utf) + 1;
        env->ReleaseStringUTFChars(jstr, utf);
        env->DeleteLocalRef(jstr);
    }

    char* args_buffer = (char*) calloc(c_arguments_size, sizeof(char));
    char** argv = (char**) malloc((size_t) argument_count * sizeof(char*));
    if (!args_buffer || !argv) {
        free(args_buffer);
        free(argv);
        return -2;
    }

    char* current_pos = args_buffer;
    for (jsize i = 0; i < argument_count; i++) {
        auto jstr = (jstring) env->GetObjectArrayElement(arguments, i);
        const char* utf = env->GetStringUTFChars(jstr, nullptr);
        size_t len = strlen(utf) + 1;
        memcpy(current_pos, utf, len);
        argv[i] = current_pos;
        current_pos += len;
        env->ReleaseStringUTFChars(jstr, utf);
        env->DeleteLocalRef(jstr);
    }

    start_redirecting_stdout_stderr();
    int node_result = node::Start((int) argument_count, argv);

    free(argv);
    free(args_buffer);
    return (jint) node_result;
}
