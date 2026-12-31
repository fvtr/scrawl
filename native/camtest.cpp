// CI helper: sends a fixed RGBA pattern through scSendFrameRGBA so a capture
// can check channel order, orientation and scaling.
//   top quarter: green   bottom-left: red   bottom-right: blue
#include <windows.h>
#include <cstdio>
#include <cstdlib>
#include <cstdint>
#include <vector>
#include "softcam.h"

int main(int argc, char** argv)
{
    int w = argc > 1 ? std::atoi(argv[1]) : 640;
    int h = argc > 2 ? std::atoi(argv[2]) : 480;
    double seconds = argc > 3 ? std::atof(argv[3]) : 10.0;
    // optional: delete and re-create the camera after this many seconds,
    // the way the app does after installing or changing the output size
    double recreate_at = argc > 4 ? std::atof(argv[4]) : -1.0;

    scCamera cam = scCreateCamera(w, h, 30.0f);
    if (!cam)
    {
        std::printf("camtest: scCreateCamera failed\n");
        return 1;
    }
    std::vector<std::uint8_t> rgba((size_t)w * h * 4);
    for (int y = 0; y < h; y++)
    {
        for (int x = 0; x < w; x++)
        {
            std::uint8_t* p = &rgba[((size_t)y * w + x) * 4];
            if (y < h / 4)      { p[0] = 0;   p[1] = 255; p[2] = 0; }
            else if (x < w / 2) { p[0] = 255; p[1] = 0;   p[2] = 0; }
            else                { p[0] = 0;   p[1] = 0;   p[2] = 255; }
            p[3] = 255;
        }
    }
    std::printf("camtest: sending %dx%d for %.1fs\n", w, h, seconds);
    std::fflush(stdout);
    bool was_connected = false;
    bool recreated = false;
    DWORD start = GetTickCount();
    while ((GetTickCount() - start) < (DWORD)(seconds * 1000))
    {
        if (!recreated && recreate_at >= 0 && (GetTickCount() - start) >= (DWORD)(recreate_at * 1000))
        {
            recreated = true;
            scDeleteCamera(cam);
            cam = scCreateCamera(w, h, 30.0f);
            std::printf("camtest: recreated=%d\n", cam ? 1 : 0);
            std::fflush(stdout);
            if (!cam) return 2;
        }
        scSendFrameRGBA(cam, rgba.data(), w * 4);
        bool connected = scIsConnected(cam);
        if (connected != was_connected)
        {
            std::printf("camtest: connected=%d\n", connected ? 1 : 0);
            std::fflush(stdout);
            was_connected = connected;
        }
        Sleep(33);
    }
    scDeleteCamera(cam);
    std::printf("camtest: done\n");
    return 0;
}
