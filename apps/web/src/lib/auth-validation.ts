export function validateAuthForm(
  mode: 'sign-in' | 'sign-up' | 'forgot-password' | 'reset-password',
  fields: {
    name: string;
    password: string;
    confirm: string;
    token?: string;
  },
): string | null {
  if (mode === 'sign-up' && !fields.name.trim()) return 'Enter your display name.';
  if (mode === 'sign-up' || mode === 'reset-password') {
    if (fields.password !== fields.confirm) return 'Passwords do not match.';
    if (fields.password.length < 12) return 'Password must be at least 12 characters.';
  }
  if (mode === 'reset-password' && !fields.token)
    return 'The reset link is missing its token. Request a new link.';
  return null;
}
