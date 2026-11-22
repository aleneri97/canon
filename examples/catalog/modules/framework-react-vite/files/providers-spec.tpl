import { render, screen } from '@testing-library/react';
import { Providers } from './providers.tsx';

test('renders what it wraps, whatever providers the libraries add', () => {
  render(
    <Providers>
      <p>inside</p>
    </Providers>,
  );

  expect(screen.getByText('inside')).toBeTruthy();
});
