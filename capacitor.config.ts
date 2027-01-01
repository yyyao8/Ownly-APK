import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.young.ownly",
  appName: "Ownly",
  webDir: "client/dist",
  loggingBehavior:"none",
  server: { iosScheme:"capacitor", androidScheme: "https" },
};
export default config;
