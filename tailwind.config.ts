import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './app/**/*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
    './lib/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        // Deep, warm-neutral cinema black. Layered rather than flat: each
        // step is a real elevation, not a translucent panel (no glass).
        void: {
          DEFAULT: '#0A0A0C',
          950: '#050506',
          900: '#0A0A0C',
          850: '#111114',
          800: '#17171B',
          700: '#212127',
          600: '#2C2C33',
        },
        edge: {
          DEFAULT: '#26262D',
          hi: '#3A3A44',
          soft: '#1C1C22',
        },
        ink: {
          50: '#FAFAFB',
          100: '#EFEFF2',
          200: '#D6D6DC',
          300: '#AFAFB8',
          400: '#83838E',
          500: '#63636D',
        },
        // The accent: a warm amber-gold, like projector light.
        reel: {
          DEFAULT: '#F5B544',
          400: '#FFC768',
          500: '#F5B544',
          600: '#D99A2B',
          700: '#A8741B',
        },
        // The accent is spelled `gold` across the components — `reel` was
        // the same palette renamed in this file only, which silently left
        // every accent in the app unbuilt. Both names now generate.
        gold: {
          DEFAULT: '#F5B544',
          400: '#FFC768',
          500: '#F5B544',
          600: '#D99A2B',
          700: '#A8741B',
        },
        // Secondary accent for interactive/hover states.
        flare: {
          DEFAULT: '#FF6B4A',
          400: '#FF8B70',
          500: '#FF6B4A',
          600: '#D94E30',
        },
        // Tertiary for "live"/recording and other status signals. Spelled `jade`
        // across the components — the same silent rename as `gold` above.
        mint: {
          DEFAULT: '#3DDC97',
          400: '#63E8B0',
          500: '#3DDC97',
          600: '#24A870',
        },
        jade: {
          DEFAULT: '#3DDC97',
          400: '#63E8B0',
          500: '#3DDC97',
          600: '#24A870',
        },
        // The cool accent for informational badges.
        azure: {
          DEFAULT: '#5AA9F0',
          400: '#7CC0F5',
          500: '#5AA9F0',
          600: '#3B87CF',
        },
        // Reelhouse TV: a warm picture-house after dark. Aubergine-black rooms,
        // velvet red, champagne-gold projector light, and cream paper type.
        night: {
          950: '#0C090B',
          900: '#130E11',
          850: '#1A1318',
          800: '#241920',
          700: '#34242C',
          600: '#49323C',
        },
        volt: {
          DEFAULT: '#D7B77A',
          200: '#F2E2BF',
          300: '#E8CF9F',
          400: '#D7B77A',
          500: '#C8A260',
          600: '#AB8448',
        },
        signal: {
          DEFAULT: '#C94B55',
          400: '#DB6A73',
          500: '#C94B55',
          600: '#A23843',
        },
        ivory: {
          DEFAULT: '#F5EFE4',
          50: '#FCF9F3',
          100: '#F5EFE4',
          200: '#E6DCCB',
          300: '#C8BCAA',
          400: '#9C9085',
          500: '#71666A',
        },
      },
      fontFamily: {
        sans: ['var(--font-inter)', 'Roboto', 'ui-sans-serif', 'system-ui', 'Segoe UI', 'Arial', 'sans-serif'],
        display: ['var(--font-space-grotesk)', 'var(--font-inter)', 'Roboto', 'ui-sans-serif', 'sans-serif'],
        editorial: ['var(--font-instrument-serif)', 'Georgia', 'Times New Roman', 'serif'],
        mono: ['var(--font-roboto-mono)', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      borderRadius: {
        none: '0',
        sm: '3px',
        DEFAULT: '6px',
        md: '8px',
        lg: '10px',
        xl: '14px',
        '2xl': '18px',
        '3xl': '24px',
        full: '9999px',
      },
      backgroundImage: {
        'grid-void':
          'linear-gradient(to right, #141418 1px, transparent 1px), linear-gradient(to bottom, #141418 1px, transparent 1px)',
        'reel-sheen': 'linear-gradient(135deg, #F5B544 0%, #FF8B3D 55%, #FF6B4A 100%)',
        // The hero's left-anchored scrim: type side dark, art side clear.
        'beam-left':
          'linear-gradient(to right, rgba(5,5,6,0.96) 0%, rgba(5,5,6,0.78) 28%, rgba(5,5,6,0.34) 58%, transparent 82%)',
        'beam-bottom':
          'linear-gradient(to top, rgba(5,5,6,1) 0%, rgba(5,5,6,0.72) 22%, rgba(5,5,6,0.18) 55%, transparent 80%)',
      },
      keyframes: {
        'pulse-live': {
          '0%, 100%': { opacity: '1', transform: 'scale(1)' },
          '50%': { opacity: '0.35', transform: 'scale(0.82)' },
        },
        // The hero's slow push-in: an image that breathes instead of sitting
        // still. 24s because anything faster reads as a slideshow.
        'ken-burns': {
          '0%': { transform: 'scale(1.04) translateY(0)' },
          '100%': { transform: 'scale(1.14) translateY(-1.5%)' },
        },
        // A light pass across a surface — the hover tell that says "this is
        // the thing you just grabbed".
        sheen: {
          '0%': { transform: 'translateX(-110%) skewX(-14deg)', opacity: '0' },
          '12%': { opacity: '0.85' },
          '60%, 100%': { transform: 'translateX(210%) skewX(-14deg)', opacity: '0' },
        },
        // Entrance for a menu or panel: grows out of its anchor.
        'pop-in': {
          '0%': { opacity: '0', transform: 'translateY(6px) scale(0.97)' },
          '100%': { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
        shimmer: {
          '0%': { transform: 'translateX(-120%)' },
          '100%': { transform: 'translateX(220%)' },
        },
        'fade-up': {
          '0%': { opacity: '0', transform: 'translateY(16px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        enter: {
          '0%': { opacity: '0', transform: 'translateY(16px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'scale-in': {
          '0%': { opacity: '0', transform: 'scale(0.94)' },
          '100%': { opacity: '1', transform: 'scale(1)' },
        },
        'slide-in-right': {
          '0%': { opacity: '0', transform: 'translateX(28px)' },
          '100%': { opacity: '1', transform: 'translateX(0)' },
        },
        'spin-slow': {
          '0%': { transform: 'rotate(0deg)' },
          '100%': { transform: 'rotate(360deg)' },
        },
        marquee: {
          '0%': { transform: 'translateX(0)' },
          '100%': { transform: 'translateX(-50%)' },
        },
        'sweep': {
          '0%': { transform: 'translateX(-100%)' },
          '100%': { transform: 'translateX(200%)' },
        },
        'grow-bar': {
          '0%': { transform: 'scaleX(0)' },
          '100%': { transform: 'scaleX(1)' },
        },
      },
      animation: {
        'pulse-live': 'pulse-live 1.4s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'ken-burns': 'ken-burns 24s ease-out both',
        sheen: 'sheen 0.9s cubic-bezier(0.22, 1, 0.36, 1) 1',
        'pop-in': 'pop-in 0.18s cubic-bezier(0.22, 1, 0.36, 1) both',
        shimmer: 'shimmer 1.8s ease-in-out infinite',
        'fade-up': 'fade-up 0.5s cubic-bezier(0.22, 1, 0.36, 1) both',
        enter: 'enter 0.5s cubic-bezier(0.22, 1, 0.36, 1) backwards',
        'scale-in': 'scale-in 0.24s cubic-bezier(0.22, 1, 0.36, 1) both',
        'slide-in-right': 'slide-in-right 0.28s cubic-bezier(0.22, 1, 0.36, 1) both',
        'spin-slow': 'spin-slow 14s linear infinite',
        marquee: 'marquee 42s linear infinite',
        sweep: 'sweep 2.4s cubic-bezier(0.4, 0, 0.2, 1) infinite',
        'grow-bar': 'grow-bar 0.3s cubic-bezier(0.22, 1, 0.36, 1) both',
      },
      transitionTimingFunction: {
        'out-expo': 'cubic-bezier(0.16, 1, 0.3, 1)',
        'in-out-soft': 'cubic-bezier(0.65, 0, 0.35, 1)',
      },
      boxShadow: {
        // Hard-edged shadows instead of soft glows: crisp, "cut out of
        // darkness" elevation rather than a hazy translucent effect.
        card: '0 1px 0 0 rgba(255,255,255,0.04) inset, 0 18px 40px -24px rgba(0,0,0,0.9)',
        'card-hover': '0 1px 0 0 rgba(255,255,255,0.07) inset, 0 28px 60px -22px rgba(0,0,0,0.95)',
        // The hover lift: the card rises off the row.
        lift: '0 1px 0 0 rgba(255,255,255,0.06) inset, 0 32px 64px -20px rgba(0,0,0,0.95), 0 0 0 1px rgba(245,181,68,0.16)',
        // Popovers and menus sit above the artwork.
        menu: '0 1px 0 0 rgba(255,255,255,0.06) inset, 0 24px 56px -16px rgba(0,0,0,0.96)',
        // The accent glow, for the play affordance and active states.
        glow: '0 0 0 1px rgba(245,181,68,0.28), 0 12px 36px -10px rgba(245,181,68,0.45)',
        reel: '0 10px 30px -12px rgba(245,181,68,0.5)',
      },
      textShadow: {
        // Type over artwork stays legible without a blurry haze.
        hard: '0 2px 12px rgba(0,0,0,0.9), 0 1px 2px rgba(0,0,0,0.95)',
        soft: '0 1px 8px rgba(0,0,0,0.8)',
      },
    },
  },
  plugins: [],
};

export default config;
