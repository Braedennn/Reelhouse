'use client';

import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transition-all duration-300 ease-out-expo active:duration-100 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary:
          'bg-gold text-void font-semibold shadow-glow hover:-translate-y-0.5 hover:bg-gold-600 hover:shadow-[0_0_0_1px_rgba(245,181,68,0.4),0_18px_44px_-10px_rgba(245,181,68,0.65)] active:translate-y-0 active:shadow-glow',
        surface: 'surface surface-hover text-ink-100 hover:-translate-y-px hover:text-white',
        soft: 'bg-void-800 text-ink-100 hover:-translate-y-px hover:bg-void-700 hover:text-white',
        outline:
          'border border-edge bg-transparent text-ink-200 hover:-translate-y-px hover:border-edge-hi hover:bg-void-800 hover:text-white',
        ghost: 'text-ink-300 hover:bg-void-800 hover:text-white',
        danger: 'bg-flare text-void font-semibold hover:-translate-y-px hover:bg-flare-600',
      },
      size: {
        sm: 'h-8 rounded-md px-3 text-xs',
        md: 'h-10 px-4 text-sm',
        lg: 'h-12 rounded-xl px-6 text-sm',
        icon: 'h-10 w-10 rounded-lg',
        'icon-sm': 'h-8 w-8 rounded-md',
      },
    },
    defaultVariants: { variant: 'surface', size: 'md' },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Component = asChild ? Slot : 'button';
    return (
      <Component
        ref={ref}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';

export { buttonVariants };
