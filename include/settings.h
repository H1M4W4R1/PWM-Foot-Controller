#pragma once

#include <stdint.h>

constexpr char kAccessPointName[] = "Grove-PWM";
constexpr char kAccessPointPassword[] = "GrovePWM-7k4m2q";
constexpr uint32_t kPwmHz = 1000;

static_assert(sizeof(kAccessPointName) > 1 && sizeof(kAccessPointName) <= 33);
static_assert(sizeof(kAccessPointPassword) >= 9 && sizeof(kAccessPointPassword) <= 64);
