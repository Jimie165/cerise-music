import { createContext } from 'react';

/** The navigation scroll key of the page around a component, for scrollers inside the page. */
export const NavigationScrollKeyContext = createContext<number | undefined>(undefined);
