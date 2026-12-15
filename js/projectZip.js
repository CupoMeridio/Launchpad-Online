/**
 * PROJECT ZIP MANAGER (projectZip.js)
 * 
 * Handles exporting and importing Launchpad-Online projects as self-contained .zip archives.
 * An exported archive contains:
 * - project.json with project manifest, pages, and pad mapping
 * - samples/page-<X>/pad-<Y>.<ext> with all assigned audio samples
 *
 * `project.json` is the only accepted manifest name: there is no legacy format
 * to support, so the reader never guesses among other .json files.
 */

import {
    buildProjectExport,
    buildDraftFromProject,
    createArchiveLookup,
    findMissingAssets,
    normalizeZipPath
} from './projectCreatorModel.js';
import { validateProject } from './projectValidator.js';
import { PROJECT_ASSET_EXTENSIONS, PRECOMPRESSED_EXTENSIONS, hasFileExtension, isAppAssetPath } from './constants.js';

let cachedJSZip = null;

async function resolveJSZip(overrideConstructor) {
    if (overrideConstructor) {
        return overrideConstructor;
    }
    if (!cachedJSZip) {
        const module = await import('./vendor/jszip.js');
        cachedJSZip = module.default || module;
    }
    return cachedJSZip;
}

function isPackageableAsset(fileName) {
    return hasFileExtension(fileName, PROJECT_ASSET_EXTENSIONS);
}

function isPrecompressedFile(fileName) {
    return hasFileExtension(fileName, PRECOMPRESSED_EXTENSIONS);
}

/**
 * Packs a Studio Creator draft into a single .zip Blob.
 * @param {object} draft - The current editor draft.
 * @param {Function} [JSZipConstructor] - Optional JSZip constructor override for tests.
 * @returns {Promise<{ blob: Blob, filename: string, exportData: object }>}
 */
export async function exportProjectToZip(draft, JSZipConstructor = null) {
    const ZipCtor = await resolveJSZip(JSZipConstructor);
    if (!ZipCtor) {
        throw new Error('JSZip library is not available');
    }

    const exportData = buildProjectExport(draft);
    const zip = new ZipCtor();

    zip.file('project.json', JSON.stringify(exportData.project, null, 2));

    // Add all audio sample files with optimal compression
    for (const item of exportData.files) {
        const fileContent = (item.file && item.file.data) ? item.file.data : item.file;
        const isPrecompressed = isPrecompressedFile(item.path);
        zip.file(item.path, fileContent, {
            compression: isPrecompressed ? 'STORE' : 'DEFLATE'
        });
    }

    const blob = await zip.generateAsync({
        type: 'blob',
        mimeType: 'application/zip',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 }
    });

    return {
        blob,
        filename: `${exportData.id}.zip`,
        exportData
    };
}

/**
 * Reads and validates a project .zip without building a Studio Creator draft.
 * The performance player only needs the manifest and the packaged files, so it
 * uses this instead of importProjectFromZip().
 * @param {Blob|File|ArrayBuffer} zipInput - The zip archive file or blob.
 * @param {Function} [JSZipConstructor] - Optional JSZip constructor override for tests.
 * @returns {Promise<{ manifest: object, fileMap: Map<string, File|Blob>, missingAssets: string[] }>}
 */
export async function readProjectArchive(zipInput, JSZipConstructor = null) {
    const ZipCtor = await resolveJSZip(JSZipConstructor);
    if (!ZipCtor) {
        throw new Error('JSZip library is not available');
    }

    const zip = await ZipCtor.loadAsync(zipInput);

    // 1. Read the one manifest the archive format defines.
    const jsonEntry = zip.file('project.json');
    if (!jsonEntry) {
        throw new Error('No project.json manifest found in the zip archive');
    }

    const jsonText = await jsonEntry.async('text');
    let manifest = null;
    try {
        manifest = JSON.parse(jsonText);
    } catch (parseError) {
        throw new Error(`Failed to parse project JSON: ${parseError.message}`);
    }

    const validation = validateProject(manifest);
    if (!validation.isValid) {
        throw new Error(`Invalid project: ${validation.errors.join('; ')}`);
    }

    // 2. Extract all audio and media assets into a file map indexed by canonical normalized path
    const fileMap = new Map();
    for (const [relativePath, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        if (!isPackageableAsset(relativePath)) continue;

        const blob = await entry.async('blob');
        const fileName = relativePath.split('/').pop();
        // Give the blob a name property so it acts like a File object in the browser
        let fileObj = blob;
        try {
            if (typeof File !== 'undefined') {
                fileObj = new File([blob], fileName, { type: blob.type || '' });
            } else {
                fileObj.name = fileName;
            }
        } catch (_) {
            fileObj.name = fileName;
        }

        fileMap.set(normalizeZipPath(relativePath), fileObj);
    }

    return {
        manifest,
        fileMap,
        // Assets declared by the manifest but absent from the archive
        missingAssets: findMissingAssets(manifest, fileMap)
    };
}

/**
 * Reads a .zip file or Blob and reconstructs a Studio Creator draft.
 * @param {Blob|File|ArrayBuffer} zipInput - The zip archive file or blob.
 * @param {Function} [JSZipConstructor] - Optional JSZip constructor override for tests.
 * @returns {Promise<{ draft: object, manifest: object, fileMap: Map, missingAssets: string[] }>}
 */
export async function importProjectFromZip(zipInput, JSZipConstructor = null) {
    const { manifest, fileMap } = await readProjectArchive(zipInput, JSZipConstructor);
    const draft = buildDraftFromProject(manifest, fileMap);

    return {
        draft,
        manifest,
        fileMap,
        missingAssets: draft.missingAssets || []
    };
}

/**
 * Builds a project configuration that the performance player can load from an
 * archive: packaged samples and appearance assets become object URLs, while
 * app-bundled assets (`assets/...`) keep their catalog paths. The returned
 * `objectUrls` are owned by the caller and must be revoked once the project is
 * replaced.
 * @param {object} projectData - Project manifest read from the archive.
 * @param {Map<string, Blob|File>|Record<string, Blob|File>} fileMap - Archive files by path.
 * @returns {{ project: object, objectUrls: string[] }}
 */
export function buildPlayableViewProject(projectData, fileMap = new Map()) {
    const { getFile } = createArchiveLookup(fileMap);
    const urlByPath = new Map();

    const toObjectUrl = (path) => {
        if (typeof path !== 'string' || !path) return path;
        if (isAppAssetPath(path)) return path;
        if (urlByPath.has(path)) return urlByPath.get(path);
        const file = getFile(path);
        if (!file) return path;
        const url = URL.createObjectURL(file);
        urlByPath.set(path, url);
        return url;
    };

    try {
        // The manifest is validated JSON, so a structured clone keeps this function
        // from mutating the caller's object before it is known to be loadable.
        const project = JSON.parse(JSON.stringify(projectData));
        project.pages = (Array.isArray(project.pages) ? project.pages : []).map(page => ({
            ...page,
            sounds: (Array.isArray(page.sounds) ? page.sounds : []).map(pad => (Array.isArray(pad)
                ? pad.map(sound => (sound ? toObjectUrl(sound) : sound))
                : pad))
        }));
        // A blob URL has no extension: the file name rides in its fragment, so
        // the player can still tell an image background or a video icon apart.
        const toNamedObjectUrl = (path) => {
            const url = toObjectUrl(path);
            return url !== path && typeof url === 'string'
                ? `${url}#${encodeURIComponent(path.split('/').pop())}`
                : url;
        };
        project.coverImage = toNamedObjectUrl(project.coverImage);
        project.skinImage = toNamedObjectUrl(project.skinImage);
        project.iconImage = toNamedObjectUrl(project.iconImage);
        project.backgroundMedia = toNamedObjectUrl(project.backgroundMedia);

        return { project, objectUrls: [...urlByPath.values()] };
    } catch (error) {
        // Never leak the URLs created before the failure.
        revokeObjectUrls([...urlByPath.values()]);
        throw error;
    }
}

/**
 * Revokes object URLs created by `buildPlayableViewProject`.
 * @param {string[]} objectUrls
 */
export function revokeObjectUrls(objectUrls = []) {
    objectUrls.forEach(url => {
        try {
            URL.revokeObjectURL(url);
        } catch (_) {
            // The URL may already be revoked; nothing else to do.
        }
    });
}
