import { render, screen } from '@testing-library/react';
import App from './App.tsx';

test('renders the name of the project as the page heading', () => {
  render(<App />);

  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('{{projectName}}');
});
