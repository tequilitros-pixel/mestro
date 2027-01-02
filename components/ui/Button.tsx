import { ButtonHTMLAttributes, forwardRef } from "react";

type Variant = "primary" | "secondary" | "danger" | "ghost";
type Size = "sm" | "md" | "lg";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

const VARIANT_CLASSES: Record<Variant, string> = {
  primary:
    "bg-primary text-on-primary shadow-[0_1px_2px_rgb(0_0_0/0.12)] hover:bg-primary/85 disabled:bg-primary/40",
  secondary:
    "bg-primary-container text-on-primary-container hover:bg-secondary-fixed-dim disabled:opacity-40",
  danger:
    "bg-error text-on-error shadow-[0_1px_2px_rgb(0_0_0/0.12)] hover:opacity-90 disabled:bg-error/40",
  ghost:
    "bg-transparent text-on-surface hover:bg-surface-container-high disabled:opacity-40",
};

const SIZE_CLASSES: Record<Size, string> = {
  sm: "min-h-8 px-3 py-1 text-[13px]",
  md: "min-h-10 px-4 py-2 text-sm",
  lg: "min-h-11 px-5 py-2.5 text-[15px]",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = "primary", size = "md", className = "", ...props }, ref) => {
    return (
      <button
        ref={ref}
        className={`rounded-xl font-semibold transition duration-150 [transition-timing-function:cubic-bezier(.2,.8,.2,1)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:scale-100 ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
        {...props}
      />
    );
  }
);

Button.displayName = "Button";
