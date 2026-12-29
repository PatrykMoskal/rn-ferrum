#include "HybridBench.hpp"
#include <cmath>

namespace margelo::nitro::benchnitro {

static double touch(const uint8_t* data, size_t size) {
  return size == 0 ? 0 : double(size) + data[0] + data[size - 1];
}

static bool isPrime(uint32_t number) {
  if (number % 2 == 0) return number == 2;
  const uint32_t root = uint32_t(std::sqrt(double(number)));
  for (uint32_t divisor = 3; divisor <= root; divisor += 2) {
    if (number % divisor == 0) return false;
  }
  return true;
}

// A buffer from JS is only valid on the JS thread, so async work needs a copy.
static std::shared_ptr<ArrayBuffer> own(const std::shared_ptr<ArrayBuffer>& data) {
  return data->isOwner() ? data : ArrayBuffer::copy(data);
}

double HybridBench::add(double a, double b) { return a + b; }
std::shared_ptr<Promise<double>> HybridBench::addAsync(double a, double b) {
  return Promise<double>::async([=] { return a + b; });
}
std::string HybridBench::echoString(const std::string& value) { return value; }
std::vector<Item> HybridBench::echoItems(const std::vector<Item>& items) { return items; }
double HybridBench::touchBytes(const std::shared_ptr<ArrayBuffer>& data) { return touch(data->data(), data->size()); }
std::shared_ptr<Promise<double>> HybridBench::touchBytesAsync(const std::shared_ptr<ArrayBuffer>& data) {
  return Promise<double>::async([data = own(data)] { return touch(data->data(), data->size()); });
}
std::shared_ptr<ArrayBuffer> HybridBench::makeBytes(double size) { return ArrayBuffer::move(std::vector<uint8_t>(size_t(size), 7)); }

std::shared_ptr<Promise<double>> HybridBench::countPrimes(double limit) {
  return Promise<double>::async([limit = uint32_t(limit)] {
    uint32_t count = 0;
    // 64 bits, because a 32-bit counter never passes a limit of UINT32_MAX.
    for (uint64_t number = 2; number <= limit; number++) count += isPrime(uint32_t(number));
    return double(count);
  });
}

std::shared_ptr<Promise<std::shared_ptr<ArrayBuffer>>> HybridBench::downscale(const std::shared_ptr<ArrayBuffer>& data, double width,
                                                                              double height, double factor) {
  return Promise<std::shared_ptr<ArrayBuffer>>::async([data = own(data), w = size_t(width), h = size_t(height), f = size_t(factor)] {
    if (f == 0 || data->size() != w * h * 4) throw std::invalid_argument("bad size");
    const uint8_t* in = data->data();
    const size_t outW = w / f, outH = h / f;
    std::vector<uint8_t> out(outW * outH * 4);
    for (size_t oy = 0; oy < outH; oy++) {
      for (size_t ox = 0; ox < outW; ox++) {
        uint64_t sum[4] = {0, 0, 0, 0};
        for (size_t y = oy * f; y < (oy + 1) * f; y++) {
          const uint8_t* pixel = in + (y * w + ox * f) * 4;
          for (size_t i = 0; i < f; i++, pixel += 4) {
            for (size_t c = 0; c < 4; c++) sum[c] += pixel[c];
          }
        }
        for (size_t c = 0; c < 4; c++) out[(oy * outW + ox) * 4 + c] = uint8_t(sum[c] / uint64_t(f * f));
      }
    }
    return ArrayBuffer::move(std::move(out));
  });
}

} // namespace margelo::nitro::benchnitro
