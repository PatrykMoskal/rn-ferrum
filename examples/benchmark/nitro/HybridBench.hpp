#pragma once
#include "HybridBenchSpec.hpp"

namespace margelo::nitro::benchnitro {

class HybridBench : public HybridBenchSpec {
public:
  HybridBench() : HybridObject(TAG) {}

  double add(double a, double b) override;
  std::shared_ptr<Promise<double>> addAsync(double a, double b) override;
  std::string echoString(const std::string& value) override;
  std::vector<Item> echoItems(const std::vector<Item>& items) override;
  double touchBytes(const std::shared_ptr<ArrayBuffer>& data) override;
  std::shared_ptr<Promise<double>> touchBytesAsync(const std::shared_ptr<ArrayBuffer>& data) override;
  std::shared_ptr<ArrayBuffer> makeBytes(double size) override;
  std::shared_ptr<Promise<double>> countPrimes(double limit) override;
  std::shared_ptr<Promise<std::shared_ptr<ArrayBuffer>>> downscale(const std::shared_ptr<ArrayBuffer>& data, double width, double height,
                                                                   double factor) override;
};

} // namespace margelo::nitro::benchnitro
