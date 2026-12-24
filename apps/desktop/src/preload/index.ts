import { contextBridge, ipcRenderer } from 'electron';

import {
  DESKTOP_BRIDGE_KEY,
  disableValidationCodeGeneration,
  LOCALE_ARGUMENT,
} from '@usee/contracts';

import { createDesktopBridge } from './desktop-bridge';

disableValidationCodeGeneration();

const locale = process.argv
  .find((argument) => argument.startsWith(LOCALE_ARGUMENT))
  ?.slice(LOCALE_ARGUMENT.length);

contextBridge.exposeInMainWorld(
  DESKTOP_BRIDGE_KEY,
  createDesktopBridge(ipcRenderer, () => crypto.randomUUID(), locale ?? 'en-US'),
);
