import { createMomentaryHold } from '../animationClasses.js';
import { alphabetCoords, numberCoords, symbolCoords } from '../animationData.js';

export function register(animations, colors) {
    const characterGroups = [
        { prefix: 'letter', coords: alphabetCoords },
        { prefix: 'number', coords: numberCoords },
        { prefix: 'symbol', coords: symbolCoords }
    ];

    colors.forEach(colorName => {
        characterGroups.forEach(({ prefix, coords }) => {
            Object.entries(coords).forEach(([char, charCoords]) => {
                animations[`${prefix}_${char}_${colorName}`] = createMomentaryHold(colorName, () => charCoords);
            });
        });
    });
}
