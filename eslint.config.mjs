import tseslint from "typescript-eslint";
export default [
  { ignores: ["dist/**", "generated/**", "data/**"] },
  {
    files: [
      "src/app/**/*.ts",
      "frontend/src/**/*.{ts,tsx}",
      "test/app.test.ts",
    ],
    languageOptions: { parser: tseslint.parser },
    rules: {
      "no-debugger": "error",
      "no-unreachable": "error",
      "no-constant-condition": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { varsIgnorePattern: "^_", argsIgnorePattern: "^_" },
      ],
    },
    plugins: { "@typescript-eslint": tseslint.plugin },
  },
];
