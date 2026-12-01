import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  compress: true,
  serverExternalPackages: ["@prisma/client", "@prisma/client-sqlite", "bcryptjs", "next-auth"],
  // @ts-ignore
  allowedDevOrigins: ["192.168.1.30", "localhost:3000"],
  experimental: {
    optimizePackageImports: ["lucide-react", "recharts", "date-fns"],
    serverActions: {
      bodySizeLimit: '10mb',
    },
  },
};

export default nextConfig;
