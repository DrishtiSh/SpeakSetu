// lucide-react has no brand marks — these are the standard, officially
// provided four-color Google "G" and four-pane Microsoft logos. Shared
// between the login buttons (Home.jsx) and the Account page's calendar
// connect buttons.
export function GoogleIcon(props) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        fill="#4285F4"
        d="M23.52 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.47a5.54 5.54 0 0 1-2.4 3.64v2.99h3.86c2.26-2.08 3.56-5.15 3.56-8.82Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.86-2.99c-1.07.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.27v3.09A11.99 11.99 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29A7.2 7.2 0 0 1 4.89 12c0-.8.14-1.57.38-2.29V6.62H1.27A11.99 11.99 0 0 0 0 12c0 1.93.46 3.76 1.27 5.38l4-3.09Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.35.6 4.59 1.79l3.44-3.44C17.94 1.19 15.24 0 12 0 7.31 0 3.26 2.69 1.27 6.62l4 3.09C6.22 6.86 8.87 4.75 12 4.75Z"
      />
    </svg>
  );
}

export function MicrosoftIcon(props) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <rect x="1" y="1" width="10.4" height="10.4" fill="#F25022" />
      <rect x="12.6" y="1" width="10.4" height="10.4" fill="#7FBA00" />
      <rect x="1" y="12.6" width="10.4" height="10.4" fill="#00A4EF" />
      <rect x="12.6" y="12.6" width="10.4" height="10.4" fill="#FFB900" />
    </svg>
  );
}
