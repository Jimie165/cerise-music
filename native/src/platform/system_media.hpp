#pragma once
#include "core/common.hpp"
#include <memory>
namespace cerise {
class SystemMedia {
    struct Impl;
    std::unique_ptr<Impl> impl_;

  public:
    explicit SystemMedia(Emit emit);
    ~SystemMedia();
    void metadata(const Json& item);
    void update(const Json& snapshot);
};
} // namespace cerise
