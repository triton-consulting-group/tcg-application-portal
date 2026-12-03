module.exports = {
  roots: ["<rootDir>/src"],
  testEnvironment: "jsdom",
  setupFilesAfterEnv: ["<rootDir>/src/setupTests.js"],
  transform: { "^.+\\.[jt]sx?$": "babel-jest" },
  moduleNameMapper: {
    "\\.(css|scss)$": "<rootDir>/scripts/testStyle.cjs",
    "\\.(png|jpg|jpeg|gif|webp|svg|ico)$": "<rootDir>/scripts/testAsset.cjs",
  },
  resetMocks: true,
};
