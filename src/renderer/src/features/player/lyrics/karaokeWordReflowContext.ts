import { createContext } from 'react';

export const BeforeRomanizationUnmount = createContext<(() => void) | undefined>(undefined);
