type WhatsAppIconProps = {
  size?: number;
  className?: string;
};

export function WhatsAppIcon({ size = 18, className }: WhatsAppIconProps) {
  return (
    <svg
      aria-hidden="true"
      className={className || 'whatsapp-brand-icon'}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d="M20.4 3.6A10.9 10.9 0 0 0 3.2 17.1L2 22l5-1.3a10.9 10.9 0 0 0 5.1 1.3h.1A10.9 10.9 0 0 0 20.4 3.6Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M8.1 7.3c.2-.5.4-.5.7-.5h.6c.2 0 .4.1.5.4l.9 2.1c.1.2 0 .4-.1.6l-.6.8c-.2.2-.1.4 0 .6.4.7 1.2 1.6 2.1 2.1.2.1.4.1.6-.1l.8-.9c.2-.2.4-.2.6-.1l2.1 1c.3.1.4.3.4.5s-.1 1.2-.7 1.8-1.4.9-2.1.8c-.8-.1-2.1-.5-3.6-1.8-1.9-1.6-3.2-3.7-3.6-4.8-.4-1.1 0-2.2.4-2.5Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
