/**
 * STATIC CATALOG GENERATOR (scripts/build-static-catalog.cjs)
 *
 * Rebuilds js/static-data.json from the project files, so the catalog never
 * duplicates metadata by hand. Each project JSON is the source of truth for
 * artist, title, creator, difficulty, origin, target device, description and
 * tutorial video; videos and skins come from their asset folders.
 *
 * Run with: npm run catalog
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PROJECTS_DIR = path.join(ROOT, 'projects');
const CATALOG_PATH = path.join(ROOT, 'js', 'static-data.json');
const VIDEOS_DIR = path.join(ROOT, 'assets', 'videos');
const SKINS_DIR = path.join(ROOT, 'assets', 'images', 'launchpad covers');

const DIFFICULTIES = ['easy', 'medium', 'hard'];
const ORIGINS = ['ableton', 'original'];
const TARGET_DEVICES = ['universal', 'legacy', 'rgb'];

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

function splitName(name) {
    const match = /^(.*?)\s+-\s+(.*)$/.exec(name);
    return match ? { artist: match[1], title: match[2] } : { artist: '', title: name };
}

function text(value) {
    return typeof value === 'string' ? value.trim() : '';
}

function projectEntry(configPath, project) {
    const name = text(project.name);
    const split = splitName(name);
    return {
        id: project.id,
        name,
        artist: text(project.artist) || split.artist,
        title: text(project.title) || split.title,
        creator: text(project.creator) || 'Launchpad PWA',
        difficulty: DIFFICULTIES.includes(project.difficulty) ? project.difficulty : '',
        origin: ORIGINS.includes(project.origin) ? project.origin : '',
        targetDevice: TARGET_DEVICES.includes(project.targetDevice) ? project.targetDevice : 'universal',
        description: text(project.description),
        video: text(project.video),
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

function main() {
    const catalog = buildCatalog();
    fs.writeFileSync(CATALOG_PATH, `${JSON.stringify(catalog, null, 2)}\n`);
    console.log(`Wrote ${catalog.projects.length} projects to ${path.relative(ROOT, CATALOG_PATH)}`);
}

if (require.main === module) main();

module.exports = { buildCatalog };
