#include "pch.h"

#include <cstdio>
#include <string_view>

#include "test_harness.h"

// With an argument, only the tests whose name contains it.
int main(int count, char** arguments) {
  // Unbuffered, so a test that ends the process still leaves its name in a piped log.
  std::setvbuf(stdout, nullptr, _IONBF, 0);

  // Windows.Data.Json needs the WinRT runtime; the media tests need Media Foundation.
  winrt::init_apartment(winrt::apartment_type::multi_threaded);
  if (FAILED(MFStartup(MF_VERSION, MFSTARTUP_NOSOCKET))) {
    std::printf("Media Foundation is unavailable\n");
    return 1;
  }

  const std::string_view wanted = count > 1 ? arguments[1] : "";
  int run = 0;
  int failures = 0;
  for (const auto& test_case : test::registry()) {
    if (std::string_view(test_case.name).find(wanted) == std::string_view::npos) {
      continue;
    }
    ++run;
    std::printf("  %s ... ", test_case.name);
    try {
      test_case.body();
      std::printf("ok\n");
    } catch (const std::exception& error) {
      ++failures;
      std::printf("FAIL\n        %s\n", error.what());
    } catch (const winrt::hresult_error& error) {
      // Not a std::exception: uncaught, it would end the run without a word.
      ++failures;
      std::printf("FAIL\n        HRESULT 0x%08X: %s\n", static_cast<unsigned>(error.code().value),
                  winrt::to_string(error.message()).c_str());
    }
  }
  std::printf("%d tests, %d failed\n", run, failures);
  return failures == 0 ? 0 : 1;
}
