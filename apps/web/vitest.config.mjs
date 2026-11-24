const vitestConfig = {
  test: {
    environment: "node",
    globals: true,
    include: ["src/**/*.spec.mjs"],
  },
};

export default vitestConfig;
