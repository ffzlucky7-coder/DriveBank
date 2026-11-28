import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  transpilePackages: ["@drivebank/shared", "@drivebank/sdk"],
};

export default nextConfig;
