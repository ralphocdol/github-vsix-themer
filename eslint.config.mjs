import js from '@eslint/js';
import globals from 'globals';
import userscripts from 'eslint-plugin-userscripts';

export default [
  js.configs.recommended,
  {
    files: ['**/*.user.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { ...globals.browser, ...globals.greasemonkey, fflate: 'readonly' },
    },
    plugins: { userscripts: { rules: userscripts.rules } },
    rules: {
      ...userscripts.configs.recommended.rules,
      'no-unused-vars': ['error', { ignoreRestSiblings: true }],
    },
  },
];