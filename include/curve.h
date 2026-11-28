#pragma once

#include <stddef.h>
#include <stdint.h>

constexpr uint16_t kAdcMax = 4095;
constexpr uint16_t kDutyMax = 1000;  // One unit is 0.1 percentage point.
constexpr uint16_t kCurveVersion = 1;
constexpr size_t kMaxPoints = 12;

struct Point {
    uint16_t adc;
    uint16_t duty;
};

struct Curve {
    uint32_t revision;
    uint16_t version;
    uint16_t count;
    Point points[kMaxPoints];
};

constexpr Curve kDefaultCurve = {0, kCurveVersion, 2, {{80, 0}, {3960, kDutyMax}}};

inline bool validCurve(const Curve &curve) {
    if (curve.version != kCurveVersion || curve.count < 2 || curve.count > kMaxPoints) {
        return false;
    }

    for (size_t index = 0; index < curve.count; ++index) {
        const Point &point = curve.points[index];
        if (point.adc > kAdcMax || point.duty > kDutyMax ||
            (index > 0 && point.adc <= curve.points[index - 1].adc)) {
            return false;
        }
    }
    return true;
}

inline uint16_t evaluateCurve(const Curve &curve, uint16_t adc) {
    if (adc <= curve.points[0].adc) {
        return curve.points[0].duty;
    }

    for (size_t index = 1; index < curve.count; ++index) {
        const Point &right = curve.points[index];
        if (adc <= right.adc) {
            const Point &left = curve.points[index - 1];
            const uint32_t span = right.adc - left.adc;
            const uint32_t weightedDuty =
                uint32_t(right.adc - adc) * left.duty +
                uint32_t(adc - left.adc) * right.duty;
            return (weightedDuty + span / 2) / span;
        }
    }
    return curve.points[curve.count - 1].duty;
}
