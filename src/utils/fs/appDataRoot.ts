import * as RNFS from '@dr.pogodin/react-native-fs';

/**
 * Folder for files the app manages itself: models, processed document text and generated files.
 * @see appDataRoot.ios.ts
 */
export const APP_DATA_ROOT = RNFS.DocumentDirectoryPath;

/** WatermelonDB name; a bare name is stored in the platform's default database folder. */
export const DATABASE_NAME = 'anythingllm';
