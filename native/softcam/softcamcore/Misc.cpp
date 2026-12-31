#include "Misc.h"

#include <windows.h>
#include <cmath>
#include <cassert>
#include <cstdarg>
#include <cstdio>


namespace softcam {


namespace {
const char FormatKey[] = "Software\\Scrawl\\Camera";
}

void DebugLog(const char* fmt, ...)
{
    char path[MAX_PATH];
    DWORD n = GetEnvironmentVariableA("SCRAWLCAM_LOG", path, MAX_PATH);
    if (n == 0 || n >= MAX_PATH)
    {
        return;
    }
    FILE* f = std::fopen(path, "a");
    if (!f)
    {
        return;
    }
    std::fprintf(f, "[%lu %llu] ", GetCurrentProcessId(), (unsigned long long)GetTickCount64());
    va_list ap;
    va_start(ap, fmt);
    std::vfprintf(f, fmt, ap);
    va_end(ap);
    std::fputc('\n', f);
    std::fclose(f);
}

void SaveLastFormat(int width, int height, float framerate)
{
    HKEY key = nullptr;
    if (RegCreateKeyExA(HKEY_CURRENT_USER, FormatKey, 0, nullptr, 0,
                        KEY_SET_VALUE, nullptr, &key, nullptr) != ERROR_SUCCESS)
    {
        return;
    }
    DWORD values[3] = {
        (DWORD)width, (DWORD)height, (DWORD)std::lround(framerate * 1000.0f) };
    const char* names[3] = { "Width", "Height", "FramerateMilli" };
    for (int i = 0; i < 3; i++)
    {
        RegSetValueExA(key, names[i], 0, REG_DWORD,
                       reinterpret_cast<const BYTE*>(&values[i]), sizeof(DWORD));
    }
    RegCloseKey(key);
}

bool LoadLastFormat(int* width, int* height, float* framerate)
{
    DWORD w = 0, h = 0, f = 0, size = sizeof(DWORD);
    if (RegGetValueA(HKEY_CURRENT_USER, FormatKey, "Width", RRF_RT_REG_DWORD, nullptr, &w, &size) != ERROR_SUCCESS)
        return false;
    size = sizeof(DWORD);
    if (RegGetValueA(HKEY_CURRENT_USER, FormatKey, "Height", RRF_RT_REG_DWORD, nullptr, &h, &size) != ERROR_SUCCESS)
        return false;
    size = sizeof(DWORD);
    if (RegGetValueA(HKEY_CURRENT_USER, FormatKey, "FramerateMilli", RRF_RT_REG_DWORD, nullptr, &f, &size) != ERROR_SUCCESS)
        f = 30000;
    if (w < 4 || w > 16384 || w % 4 != 0 || h < 4 || h > 16384 || h % 4 != 0)
        return false;
    *width = (int)w;
    *height = (int)h;
    *framerate = (f >= 1000 && f <= 240000) ? (float)f / 1000.0f : 30.0f;
    return true;
}


Timer::Timer()
{
    QueryPerformanceCounter((LARGE_INTEGER*)&m_clock);
    QueryPerformanceFrequency((LARGE_INTEGER*)&m_frequency);
}

float Timer::get()
{
    std::uint64_t now;
    QueryPerformanceCounter((LARGE_INTEGER*)&now);
    float elapsed = (float)((double)int64_t(now - m_clock) / (double)m_frequency);
    return elapsed;
}

void Timer::rewind(float delta)
{
    uint64_t delta_clock = (uint64_t)std::round(delta * (double)m_frequency);
    m_clock += delta_clock;
}

void Timer::reset()
{
    QueryPerformanceCounter((LARGE_INTEGER*)&m_clock);
}

void Timer::sleep(float seconds)
{
    if (seconds <= 0.0f)
    {
        return;
    }
    unsigned delay_msec = (unsigned)std::round(seconds * 1000.0f);
    if (delay_msec == 0)
    {
        delay_msec = 1;
    }
    HANDLE e = CreateEventA(nullptr, false, false, nullptr);
    if (e == nullptr)
    {
        // fallback to older API
        Sleep(delay_msec);
        return;
    }
    MMRESULT ret = timeSetEvent(
                    delay_msec,
                    1,
                    (LPTIMECALLBACK)e,
                    0,
                    TIME_ONESHOT | TIME_CALLBACK_EVENT_SET);
    if (ret == 0)
    {
        // fallback to older API
        CloseHandle(e);
        Sleep(delay_msec);
        return;
    }
    WaitForSingleObject(e, INFINITE);
    CloseHandle(e);
}


NamedMutex::NamedMutex(const char* name) :
    m_handle(CreateMutexA(nullptr, false, name), closeHandle)
{
    assert( m_handle.get() != nullptr && "Creating a named mutex failed" );
}

void NamedMutex::lock()
{
    WaitForSingleObject(m_handle.get(), INFINITE);
}

void NamedMutex::unlock()
{
    bool ret = ReleaseMutex(m_handle.get());

    assert( ret == true && "Tried to release a mutex that is not locked" );
    (void)ret;
}

void NamedMutex::closeHandle(void* ptr)
{
    if (ptr)
    {
        #ifndef NDEBUG
        // checks for the error of closing still owned mutex
        bool ret1 = ReleaseMutex(ptr);
        assert( ret1 == false && "Tried to delete a mutex that is locked" );
        #endif

        bool ret2 = CloseHandle(ptr);

        assert( ret2 == true && "CloseHandle() for a mutex failed" );
        (void)ret2;
    }
}

SharedMemory
SharedMemory::create(const char* name, unsigned long size)
{
    return SharedMemory(name, size);
}

SharedMemory
SharedMemory::open(const char* name)
{
    return SharedMemory(name);
}

SharedMemory::SharedMemory(const char* name, unsigned long size)
{
    m_handle.reset(
        CreateFileMappingA(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE, 0, size, name),
        closeHandle);
    // scrawl: a consumer (e.g. Discord) can keep the old mapping open for a
    // moment after scrawl restarts. Reuse it when it is large enough instead
    // of failing, so the camera comes back without reopening it in Discord.
    const DWORD create_error = GetLastError();
    const bool existed = m_handle && create_error == ERROR_ALREADY_EXISTS;
    DebugLog("shm create %s size=%lu handle=%p err=%lu", name, size, m_handle.get(), create_error);
    if (m_handle)
    {
        m_address.reset(
            MapViewOfFile(m_handle.get(), FILE_MAP_WRITE, 0, 0, 0),
            unmap);
        if (m_address)
        {
            if (!existed)
            {
                m_size = size;
                return;
            }
            MEMORY_BASIC_INFORMATION meminfo;
            if (0 < VirtualQuery(m_address.get(), &meminfo, sizeof(meminfo)) &&
                meminfo.RegionSize >= size)
            {
                m_size = size;
                return;
            }
        }
    }
    release();
}

SharedMemory::SharedMemory(const char* name)
{
    m_handle.reset(
        OpenFileMappingA(FILE_MAP_WRITE, false, name),
        closeHandle);
    DebugLog("shm open %s handle=%p err=%lu", name, m_handle.get(), m_handle ? 0ul : GetLastError());
    if (m_handle)
    {
        m_address.reset(
            MapViewOfFile(m_handle.get(), FILE_MAP_WRITE, 0, 0, 0),
            unmap);
        if (m_address)
        {
            MEMORY_BASIC_INFORMATION meminfo;
            if (0 < VirtualQuery(m_address.get(), &meminfo, sizeof(meminfo)))
            {
                m_size = (unsigned long)meminfo.RegionSize;
                return;
            }
        }
    }
    release();
}

void
SharedMemory::release()
{
    m_size = 0;
    m_address.reset();
    m_handle.reset();
}

void
SharedMemory::closeHandle(void* ptr)
{
    if (ptr)
    {
        bool ret = CloseHandle(ptr);

        assert( ret == true && "CloseHandle() for a shared memory failed" );
        (void)ret;
    }
}

void
SharedMemory::unmap(void* ptr)
{
    if (ptr)
    {
        UnmapViewOfFile(ptr);
    }
}

} //namespace softcam
