const tokens = require('@vaartiva/design-tokens/tokens.json');

const colorRoles = (theme) => {
  const colors = theme.color;

  return {
    canvas: colors.background.canvas.$value,
    surface: colors.background.surface.$value,
    raised: colors.background.raised.$value,
    'text-primary': colors.text.primary.$value,
    'text-secondary': colors.text.secondary.$value,
    'border-subtle': colors.border.subtle.$value,
    'action-primary': colors.action.primary.$value,
    'action-on-primary': colors.action.onPrimary.$value,
    'status-success': colors.status.success.$value,
    'ai-accent': colors.ai.accent.$value,
  };
};

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{js,jsx,ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        ...colorRoles(tokens.semantic.light),
        dark: colorRoles(tokens.semantic.dark),
      },
    },
  },
  plugins: [],
};
