import * as RNFS from '@dr.pogodin/react-native-fs';

/**
 * Folder for files the app manages itself: models, processed document text and generated files.
 * Documents is browsable in the Files app on iOS, so only user-facing exports go there. The
 * folder is created (and models kept out of iCloud backups) in `AppDelegate.swift`.
 * @see appDataRoot.ts
 */
export const APP_DATA_ROOT = `${RNFS.LibraryDirectoryPath}/Application Support`;

/** WatermelonDB treats a name starting with `/` as the full path of the database file. */
export const DATABASE_NAME = `${APP_DATA_ROOT}/anythingllm.db`;
