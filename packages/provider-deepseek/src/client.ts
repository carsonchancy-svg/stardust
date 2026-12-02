import { ProviderDriverKind } from "@t3tools/contracts";
import { defineProviderClient } from "@t3tools/provider-core/client";

import { DeepSeekSettings } from "./settings.ts";

export const deepseekClient = defineProviderClient({
  driverKind: ProviderDriverKind.make("deepseek"),
  label: "DeepSeek / API",
  modelFamilies: ["DeepSeek ", "Grok "],
  settingsSchema: DeepSeekSettings,
  icon: {
    viewBox: "0 0 24 24",
    fill: { light: "#2563EB", dark: "#60A5FA" },
    paths: [
      {
        d: "M12 2.5C6.75 2.5 2.5 6.75 2.5 12S6.75 21.5 12 21.5 21.5 17.25 21.5 12 17.25 2.5 12 2.5Zm0 2.2c4.03 0 7.3 3.27 7.3 7.3 0 1.85-.69 3.54-1.83 4.82-.48-1.64-1.63-3.03-3.22-3.79 1.07-.71 1.75-1.91 1.75-3.28 0-2.21-1.79-4-4-4s-4 1.79-4 4c0 1.37.68 2.57 1.75 3.28-1.59.76-2.74 2.15-3.22 3.79A7.26 7.26 0 0 1 4.7 12c0-4.03 3.27-7.3 7.3-7.3Zm0 3.25a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6Z",
      },
    ],
  },
});
