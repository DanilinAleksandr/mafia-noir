import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { resetMemorySession } from '../net/session';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  resetMemorySession();
});

// jsdom не умеет прокручивать окно
window.scrollTo = () => {};
