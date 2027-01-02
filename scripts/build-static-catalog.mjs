/**
 * STATIC CATALOG GENERATOR (scripts/build-static-catalog.mjs)
 *
 * Rebuilds js/static-data.json from the project files, so the catalog never
 * duplicates metadata by hand. Each project JSON is the source of truth for
 * artist, title, creator, difficulty, origin, target device, automatic page
 * change, description and tutorial video; videos and skins come from their asset folders.
 *
 * Metadata normalization is shared with the app (js/projectCreatorModel.js),
 * so the catalog and an exported project always derive artist/title and drop
 * unknown difficulty/origin values the same way.
 *
 * It also keeps scripts/media-manifest.json up to date, and stops if a media
 * file was changed in place: see scripts/mediaManifest.mjs.
 *
 * Run with: npm run catalog
 *           npm run catalog -- --accept-media-changes   (media changed before any deploy)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizeTargetDevice } from '../js/constants.js';
import { normalizeProjectMetadata } from '../js/projectCreatorModel.js';
import { hasPageChanges } from '../js/projectModel.js';
import { updateMediaManifest } from './mediaManifest.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECTS_DIR = path.join(ROOT, 'projects');
const CATALOG_PATH = path.join(ROOT, 'js', 'static-data.json');
const VIDEOS_DIR = path.join(ROOT, 'assets', 'videos');
const SKINS_DIR = path.join(ROOT, 'assets', 'images', 'launchpad covers');

function listFiles(directory, matches) {
    if (!fs.existsSync(directory)) return [];
    return fs.readdirSync(directory, { withFileTypes: true })
        .filter(entry => entry.isFile() && matches(entry.name))
        .map(entry => entry.name)
        .sort((first, second) => first.localeCompare(second));
}

/** Finds a project's manifest inside its folder, preferring <folder>.json. */
function findProjectConfig(folderPath) {
    const files = listFiles(folderPath, name => name.toLowerCase().endsWith('.json'));
    if (files.length === 0) return null;
    const folderName = path.basename(folderPath);
    const preferred = files.find(name => name === `${folderName}.json`)
        || files.find(name => name === 'project.json')
        || files[0];
    return path.join(folderPath, preferred);
}

function resolveAssetRef(configPath, ref) {
    const value = typeof ref === 'string' ? ref.trim() : '';
    if (!value || value.startsWith('http') || value.startsWith('/') || value.startsWith('assets/')) return value;
    const base = path.relative(ROOT, path.dirname(configPath)).split(path.sep).join('/');
    return base ? `${base}/${value}` : value;
}

function projectEntry(configPath, project) {
    const name = typeof project.name === 'string' ? project.name.trim() : '';
    const metadata = normalizeProjectMetadata(project);
    return {
        id: project.id,
        name,
        artist: metadata.artist,
        title: metadata.title,
        creator: metadata.creator || 'Launchpad PWA',
        difficulty: metadata.difficulty,
        origin: metadata.origin,
        targetDevice: normalizeTargetDevice(project.targetDevice),
        autoPageChange: hasPageChanges(project),
        description: metadata.description,
        video: metadata.video,
        coverImage: resolveAssetRef(configPath, project.coverImage),
        iconImage: resolveAssetRef(configPath, project.iconImage),
        configPath: path.relative(ROOT, configPath).split(path.sep).join('/')
    };
}

function readProjects() {
    if (!fs.existsSync(PROJECTS_DIR)) return [];
    return fs.readdirSync(PROJECTS_DIR, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .flatMap(entry => {
            const configPath = findProjectConfig(path.join(PROJECTS_DIR, entry.name));
            if (!configPath) return [];
            try {
                return [projectEntry(configPath, JSON.parse(fs.readFileSync(configPath, 'utf8')))];
            } catch (error) {
                throw new Error(`Cannot read ${configPath}: ${error.message}`);
            }
        });
}

/** Keeps the catalog's existing order for known projects, appending new ones by name. */
function orderProjects(projects) {
    let existingOrder = [];
    try {
        existingOrder = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8')).projects.map(project => project.configPath);
    } catch {
        existingOrder = [];
    }
    const rank = new Map(existingOrder.map((configPath, index) => [configPath, index]));
    return projects.sort((first, second) => {
        const firstRank = rank.has(first.configPath) ? rank.get(first.configPath) : Number.MAX_SAFE_INTEGER;
        const secondRank = rank.has(second.configPath) ? rank.get(second.configPath) : Number.MAX_SAFE_INTEGER;
        return firstRank - secondRank || first.name.localeCompare(second.name);
    });
}

function buildCatalog() {
    return {
        videos: listFiles(VIDEOS_DIR, name => /\.(mp4|webm)$/i.test(name)),
        skins: listFiles(SKINS_DIR, name => /\.(png|jpe?g)$/i.test(name)),
        projects: orderProjects(readProjects())
    };
}

/** Updates scripts/media-manifest.json; refuses media changed in place (see mediaManifest.mjs). */
function updateMedia(acceptChanges) {
    try {
        const media = updateMediaManifest(ROOT, { acceptChanges });
        if (media.written) {
            const accepted = media.changed.length ? `, ${media.changed.length} changed (accepted)` : '';
            console.log(`Media manifest (${media.mediaCache}): ${media.added.length} added, `
                + `${media.removed.length} removed${accepted}`);
        }
        return true;
    } catch (error) {
        if (!error.changedMedia) throw error;
        console.error(error.message);
        return false;
    }
}

function main() {
    // Media first: nothing is written when a published file was changed in place.
    if (!updateMedia(process.argv.includes('--accept-media-changes'))) {
        process.exitCode = 1;
        return;
    }
    const catalog = buildCatalog();
    fs.writeFileSync(CATALOG_PATH, `${JSON.stringify(catalog, null, 2)}\n`);
    console.log(`Wrote ${catalog.projects.length} projects to ${path.relative(ROOT, CATALOG_PATH)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();

export { buildCatalog };
