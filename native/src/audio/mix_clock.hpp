#pragma once
#include "core/common.hpp"
#include <array>
#include <cmath>
#include <vector>

namespace cerise {
// Immutable source/output mapping; readers and callbacks borrow it until their deck stops.
struct MixClock {
    std::vector<std::array<double, 2>> points;
    bool outgoing = false;
    double handover = 0, incomingGain = 1;
    bool leadBeat = false, leadBody = false;
    static MixClock parse(const Json& values) {
        MixClock result;
        if (!values.is_array() || values.size() < 2 || values.size() > 10000)
            throw Error("INVALID_INPUT", "Invalid mix clock");
        for (const auto& point : values) {
            if (!point.is_array() || point.size() != 2)
                throw Error("INVALID_INPUT", "Invalid clock point");
            const std::array<double, 2> next{point.at(0).get<double>(), point.at(1).get<double>()};
            if (!std::isfinite(next[0]) || !std::isfinite(next[1]) || next[0] < 0 || next[1] < 0)
                throw Error("INVALID_INPUT", "Invalid clock position");
            if (!result.points.empty()) {
                const auto& previous = result.points.back();
                const auto rate = (next[1] - previous[1]) / (next[0] - previous[0]);
                if (next[0] <= previous[0] || next[1] <= previous[1] || rate < 0.84 || rate > 1.19)
                    throw Error("INVALID_INPUT", "Invalid mix clock speed");
            }
            result.points.push_back(next);
        }
        return result;
    }
    double map(double value, std::size_t input, std::size_t output) const noexcept {
        if (value <= points.front()[input])
            return points.front()[output] + value - points.front()[input];
        if (value >= points.back()[input])
            return points.back()[output] + value - points.back()[input];
        const auto next =
            std::lower_bound(points.begin(), points.end(), value,
                             [input](const auto& point, double x) { return point[input] < x; });
        const auto& previous = *(next - 1);
        return previous[output] + (value - previous[input]) *
                                      (next->at(output) - previous[output]) /
                                      (next->at(input) - previous[input]);
    }
    double source(double output) const noexcept { return map(output, 0, 1); }
    double output(double source) const noexcept { return map(source, 1, 0); }
    double rate(double sourcePosition) const noexcept {
        if (sourcePosition < points.front()[1] || sourcePosition >= points.back()[1])
            return 1;
        const auto time = output(sourcePosition);
        return (source(time + 0.01) - source(time)) / 0.01;
    }
};
} // namespace cerise
