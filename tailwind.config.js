/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./App.{js,jsx,ts,tsx}", "./src/**/*.{js,jsx,ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      fontWeight: {
        bold: '700',
        medium: '500',
        regular: '400',
        light: '300',
        semibold: '600',
      },
    },
  },
  plugins: [
    // Dark is the base style of every class. `light:` adds the override for the light color scheme,
    // eg. `bg-[#1B1B1E] light:bg-[#EDF2FA]`.
    function ({ addVariant }) {
      addVariant('light', '@media (prefers-color-scheme: light)');
    },
  ],
}
