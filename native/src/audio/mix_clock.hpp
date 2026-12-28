#pragma once
#include "core/common.hpp"
#include <array>
#include <cmath>
#include <optional>
#include <vector>

namespace cerise {
struct EchoOut {
    // Output seconds for the send, dry cut and delay; feedback is a linear gain.
    double start = 0, cut = 0, delay = 0, feedback = 0;
};

struct ReverbOut {
    // Output seconds for reverb send start, send peak, dry cut (== duration if no early cut),
    // T60 decay in seconds, and linear send level.
    double start = 0, sendEnd = 0, dryCut = 0, decay = 4.0, wet = 0.5;
};

// Immutable source/output mapping; readers and callbacks borrow it until their deck stops.
struct MixClock {
    std::vector<std::array<double, 2>> points;
    double stretchEnd = 0;
    bool outgoing = false;
    double handover = 0, incomingGain = 1;
    // Output seconds into the transition at which B is reported as the current song.
    double announce = 0;
    bool leadBeat = false, leadBody = false;
    // A native-speed transition already scheduled before Windows fell back to PCM.
    std::optional<double> spatialFadeIn;
    std::optional<EchoOut> echoOut;
    void setEchoOut(const Json& value, double duration) {
        if (value.is_null()) {
            echoOut.reset();
            return;
        }
        const auto number = [&value](const char* key) {
            if (!value.is_object() || !value.contains(key) || !value.at(key).is_number())
                throw Error("INVALID_INPUT", "Invalid echo out");
            const auto n = value.at(key).get<double>();
            if (!std::isfinite(n))
                throw Error("INVALID_INPUT", "Invalid echo out");
            return n;
        };
        const EchoOut config{number("start"), number("cut"), number("delay"), number("feedback")};
        if (!(config.start >= 0 && config.start < config.cut && config.cut < duration &&
              config.delay >= 0.1 && config.delay <= 1.0 && config.feedback >= 0.15 &&
              config.feedback <= 0.75))
            throw Error("INVALID_INPUT", "Invalid echo out");
        echoOut = config;
    }
    std::optional<ReverbOut> reverbOut;
    void setReverbOut(const Json& value, double duration) {
        if (value.is_null()) {
            reverbOut.reset();
            return;
        }
        const auto number = [&value](const char* key) {
            if (!value.is_object() || !value.contains(key) || !value.at(key).is_number())
                throw Error("INVALID_INPUT", "Invalid reverb out");
            const auto n = value.at(key).get<double>();
            if (!std::isfinite(n))
                throw Error("INVALID_INPUT", "Invalid reverb out");
            return n;
        };
        const ReverbOut config{number("start"), number("send_end"), number("dry_cut"),
                               number("decay"), number("wet")};
        if (!(config.start >= 0 && config.sendEnd > config.start && config.sendEnd <= duration &&
              config.dryCut >= config.sendEnd && config.dryCut <= duration && config.decay >= 1.0 &&
              config.decay <= 8.0 && config.wet >= 0.05 && config.wet <= 1.0))
            throw Error("INVALID_INPUT", "Invalid reverb out");
        reverbOut = config;
    }
    std::vector<std::array<double, 7>> bandKnots;
    bool flatBands = false;
    void setBands(const Json& values, double duration) {
        if (!values.is_array() || values.size() > 64)
            throw Error("INVALID_INPUT", "Invalid band envelope");
        std::vector<std::array<double, 7>> knots;
        for (const auto& row : values) {
            if (!row.is_array() || row.size() != 7)
                throw Error("INVALID_INPUT", "Invalid band knot");
            std::array<double, 7> knot{};
            for (std::size_t i = 0; i < knot.size(); ++i) {
                knot[i] = row.at(i).get<double>();
                if (!std::isfinite(knot[i]) || knot[i] < 0 || (i && knot[i] > 1))
                    throw Error("INVALID_INPUT", "Invalid band gain");
            }
            if (!knots.empty() && knot[0] <= knots.back()[0])
                throw Error("INVALID_INPUT", "Unordered band envelope");
            knots.push_back(knot);
        }
        if (!knots.empty() && (knots.size() < 2 || knots.front()[0] != 0 ||
                               !(std::abs(knots.back()[0] - duration) <= 1e-6)))
            throw Error("INVALID_INPUT", "Band envelope outside transition");
        if (!knots.empty())
            for (std::size_t i = 1; i < 7; ++i)
                if (knots.front()[i] != (i <= 3 ? 1 : 0) || knots.back()[i] != (i <= 3 ? 0 : 1))
                    throw Error("INVALID_INPUT", "Discontinuous band envelope endpoints");
        bandKnots = std::move(knots);
        flatBands = !bandKnots.empty() && std::ranges::all_of(bandKnots, [](const auto& knot) {
            return knot[1] == knot[2] && knot[2] == knot[3] && knot[4] == knot[5] &&
                   knot[5] == knot[6];
        });
    }
    // {output seconds, A LP Hz, A HP Hz, B LP Hz, B HP Hz}; empty disables the sweep.
    std::vector<std::array<double, 5>> filterKnots;
    void setFilters(const Json& values, double duration) {
        if (!values.is_array() || values.size() < 2 || values.size() > 64)
            throw Error("INVALID_INPUT", "Invalid filter sweep");
        std::vector<std::array<double, 5>> knots;
        for (const auto& row : values) {
            if (!row.is_array() || row.size() != 5)
                throw Error("INVALID_INPUT", "Invalid filter knot");
            std::array<double, 5> knot{};
            for (std::size_t i = 0; i < knot.size(); ++i) {
                if (!row.at(i).is_number())
                    throw Error("INVALID_INPUT", "Invalid filter knot");
                knot[i] = row.at(i).get<double>();
            }
            if (!std::isfinite(knot[0]) || knot[0] < 0 ||
                (!knots.empty() && knot[0] <= knots.back()[0]))
                throw Error("INVALID_INPUT", "Unordered filter sweep");
            for (std::size_t i = 1; i < knot.size(); ++i)
                if (!std::isfinite(knot[i]) || knot[i] < 10 || knot[i] > 24000)
                    throw Error("INVALID_INPUT", "Invalid filter cutoff");
            knots.push_back(knot);
        }
        if (knots.front()[0] != 0 || !(std::abs(knots.back()[0] - duration) <= 1e-6))
            throw Error("INVALID_INPUT", "Filter sweep outside transition");
        filterKnots = std::move(knots);
    }
    // Cutoffs at `time`, moving at a steady number of octaves per second between knots.
    std::array<double, 4> cutoffs(double time) const noexcept {
        const auto next = std::lower_bound(filterKnots.begin(), filterKnots.end(), time,
                                           [](const auto& p, double t) { return p[0] < t; });
        const auto& b = next == filterKnots.end() ? filterKnots.back() : *next;
        const auto& a = next == filterKnots.begin() ? b : *(next - 1);
        const auto p = a[0] == b[0] ? 0 : std::clamp((time - a[0]) / (b[0] - a[0]), 0.0, 1.0);
        std::array<double, 4> result{};
        for (std::size_t i = 0; i < result.size(); ++i)
            result[i] = a[i + 1] * std::pow(b[i + 1] / a[i + 1], p);
        return result;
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
                if (next[0] <= previous[0] || next[1] <= previous[1] || rate < 0.78 || rate > 1.28)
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
