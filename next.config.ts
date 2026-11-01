import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // `pg` is a native-backed driver: keep it external to the server bundle.
  serverExternalPackages: ["pg"],
};

export default nextConfig;
