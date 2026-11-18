#pragma once
#include "core/common.hpp"
#include <array>
#include <cmath>
#include <vector>

namespace cerise {
// Immutable source/output mapping; readers and callbacks borrow it until their deck stops.
struct MixClock {
    std::vector<std::array<double, 2>> points;
    double stretchEnd = 0;
    bool outgoing = false;
    double handover = 0, incomingGain = 1;
    // Output seconds into the transition at which B is reported as the current song.
    double announce = 0;
    bool leadBeat = false, leadBody = false;
    std::vector<std::array<double, 7>> bandKnots;
    void setBands(const Json& values, double duration) {
        if (!values.is_array() || values.size() > 32)
            throw Error("INVALID_INPUT", "Invalid band envelope");
        for (const auto& row : values) {
            if (!row.is_array() || row.size() != 7)
                throw Error("INVALID_INPUT", "Invalid band knot");
            std::array<double, 7> knot{};
            for (std::size_t i = 0; i < knot.size(); ++i) {
                knot[i] = row.at(i).get<double>();
                if (!std::isfinite(knot[i]) || knot[i] < 0 || (i && knot[i] > 1))
                    throw Error("INVALID_INPUT", "Invalid band gain");
            }
            if (!bandKnots.empty() && knot[0] <= bandKnots.back()[0])
                throw Error("INVALID_INPUT", "Unordered band envelope");
            bandKnots.push_back(knot);
        }
        if (!bandKnots.empty() && (bandKnots.size() < 2 || bandKnots.front()[0] != 0 ||
                                   std::abs(bandKnots.back()[0] - duration) > 1e-6))
            throw Error("INVALID_INPUT", "Band envelope outside transition");
        if (!bandKnots.empty())
            for (std::size_t i = 1; i < 7; ++i)
                if (bandKnots.front()[i] != (i <= 3 ? 1 : 0) ||
                    bandKnots.back()[i] != (i <= 3 ? 0 : 1))
                    throw Error("INVALID_INPUT", "Discontinuous band envelope endpoints");
    }
    // {output seconds, A low-pass Hz, B high-pass Hz}; empty leaves both decks unfiltered.
    std::vector<std::array<double, 3>> filterKnots;
    void setFilters(const Json& values, double duration) {
        if (!values.is_array() || values.size() > 32)
            throw Error("INVALID_INPUT", "Invalid filter sweep");
        for (const auto& row : values) {
            if (!row.is_array() || row.size() != 3)
                throw Error("INVALID_INPUT", "Invalid filter knot");
            const std::array<double, 3> knot{row.at(0).get<double>(), row.at(1).get<double>(),
                                             row.at(2).get<double>()};
            if (!std::isfinite(knot[0]) || knot[0] < 0 ||
                (!filterKnots.empty() && knot[0] <= filterKnots.back()[0]))
                throw Error("INVALID_INPUT", "Unordered filter sweep");
            for (std::size_t i = 1; i < 3; ++i)
                if (!std::isfinite(knot[i]) || knot[i] < 10 || knot[i] > 24000)
                    throw Error("INVALID_INPUT", "Invalid filter cutoff");
            filterKnots.push_back(knot);
        }
        if (!filterKnots.empty() && (filterKnots.size() < 2 || filterKnots.front()[0] != 0 ||
                                     std::abs(filterKnots.back()[0] - duration) > 1e-6))
            throw Error("INVALID_INPUT", "Filter sweep outside transition");
    }
    // Cutoffs at `time`, moving at a steady number of octaves per second between knots.
    std::array<double, 2> cutoffs(double time) const noexcept {
        const auto next = std::lower_bound(filterKnots.begin(), filterKnots.end(), time,
                                           [](const auto& p, double t) { return p[0] < t; });
        const auto& b = next == filterKnots.end() ? filterKnots.back() : *next;
        const auto& a = next == filterKnots.begin() ? b : *(next - 1);
        const auto p = a[0] == b[0] ? 0 : std::clamp((time - a[0]) / (b[0] - a[0]), 0.0, 1.0);
        return {a[1] * std::pow(b[1] / a[1], p), a[2] * std::pow(b[2] / a[2], p)};
    }
    std::array<double, 6> bands(double time) const noexcept {
        std::array<double, 6> gains{};
        const auto next = std::lower_bound(bandKnots.begin(), bandKnots.end(), time,
                                           [](const auto& p, double t) { return p[0] < t; });
        const auto& b = next == bandKnots.end() ? bandKnots.back() : *next;
        const auto& a = next == bandKnots.begin() ? b : *(next - 1);
        const auto p = a[0] == b[0] ? 0 : std::clamp((time - a[0]) / (b[0] - a[0]), 0.0, 1.0);
        const auto s = p * p * (3 - 2 * p);
        for (std::size_t i = 0; i < gains.size(); ++i)
            gains[i] = a[i + 1] + (b[i + 1] - a[i + 1]) * s;
        return gains;
    }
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
                if (std::abs(rate - 1) > 1e-7)
                    result.stretchEnd = next[1];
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
