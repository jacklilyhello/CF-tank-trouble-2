// Embedded in Cloudflare Script Studio as well as the hosted Playwright job.
// The caller has already loaded the verified preview's Menu in a fresh context.
async function fullscreenFallback({page, check, snap}) {
    const shell = page.locator('#game-shell');
    const toggle = page.locator('#game-fullscreen');
    const initialViewport = page.viewportSize();
    const screenshots = [];

    async function observe() {
        return page.evaluate(() => {
            const root = document.getElementById('game-shell');
            const box = el => {
                const {x, y, width, height} = el.getBoundingClientRect();
                return {x, y, width, height};
            };
            const controls = ['game-help', 'game-home', 'game-back', 'game-ranking', 'game-fullscreen'];
            const rect = root.getBoundingClientRect();
            return {
                native: Boolean(document.fullscreenElement || document.webkitFullscreenElement),
                fallback: root.classList.contains('viewport-fullscreen'),
                nativeMethodsUnavailable: typeof root.requestFullscreen !== 'function' &&
                    typeof root.webkitRequestFullscreen !== 'function',
                viewport: {width: innerWidth, height: innerHeight},
                shell: box(root),
                canvas: box(document.getElementById('c2canvas')),
                controlsInside: controls.every(id => {
                    const el = document.getElementById(id);
                    const r = el.getBoundingClientRect();
                    return root.contains(el) && r.width > 0 && r.height > 0 &&
                        r.left >= rect.left - 1 && r.top >= rect.top - 1 &&
                        r.right <= rect.right + 1 && r.bottom <= rect.bottom + 1;
                })
            };
        });
    }

    async function measure(width, height) {
        await page.setViewportSize({width, height});
        // The browser resize and Construct's letterbox update can land on separate frames.
        await page.waitForFunction(({w, h}) => {
            const c = document.getElementById('c2canvas').getBoundingClientRect();
            return innerWidth === w && innerHeight === h &&
                Math.abs(c.width - Math.min(w, h * 965 / 644)) <= 1 &&
                Math.abs(c.height - Math.min(h, w * 644 / 965)) <= 1;
        }, {w: width, h: height}, {timeout: 6000});
        const result = await observe();
        const {shell: r, canvas: c, viewport: v} = result;
        check(result.fallback && result.nativeMethodsUnavailable && !result.native,
            'Expected viewport fallback with both native entry points unavailable');
        check(Math.abs(r.x) <= 1 && Math.abs(r.y) <= 1 && Math.abs(r.width - v.width) <= 1 &&
            Math.abs(r.height - v.height) <= 1 && result.controlsInside,
            'Fallback shell or controls do not fit the available viewport');
        check(Math.abs(c.width / c.height - 965 / 644) < .004 &&
            Math.abs(c.x + c.width / 2 - v.width / 2) <= 2 &&
            Math.abs(c.y + c.height / 2 - v.height / 2) <= 2,
            'Fallback canvas lost its original aspect ratio or centered letterbox');
        return result;
    }

    async function confirmExit() {
        await page.waitForFunction(() => !document.getElementById('game-shell')
            .classList.contains('viewport-fullscreen') &&
            document.getElementById('game-fullscreen').getAttribute('aria-pressed') === 'false');
        const result = await observe();
        check(!result.native && !result.fallback, 'Fallback exit left fullscreen active');
    }

    // Mask the two browser capabilities only on the page's fullscreen target.
    // Keep the game engine, key events, browser viewport and fullscreen UI intact.
    await shell.evaluate(el => {
        for (const key of ['requestFullscreen', 'webkitRequestFullscreen']) {
            Object.defineProperty(el, key, {value: undefined, configurable: true});
        }
    });
    try {
        await toggle.click();
        await page.waitForFunction(() => document.getElementById('game-fullscreen')
            .getAttribute('aria-pressed') === 'true');
        const wide = await measure(860, 480);
        await snap('fallback-wide');
        screenshots.push('fallback-wide');
        const tall = await measure(716, 570);
        await snap('fallback-tall');
        screenshots.push('fallback-tall');

        await page.locator('#game-help').click();
        const binding = page.locator('[data-bind="P3Fire_"]');
        await binding.click();
        await page.keyboard.press('Digit0');
        check((await binding.textContent()).includes('顶排 0'), 'Key capture failed in viewport fallback');
        await page.locator('#keys-cancel').click();
        await page.locator('#game-panel').waitFor({state:'hidden'});

        // Click the center of the original fourth mode label in 965 x 644 game coordinates.
        const c = tall.canvas;
        await page.mouse.click(c.x + c.width * 832 / 965, c.y + c.height * 449 / 644);
        await page.waitForFunction(() =>
            (document.getElementById('game-panel').dataset.view === 'verify' &&
                document.getElementById('verify-mode').textContent.startsWith('4 人模式')) ||
            window.cr_getC2Runtime().running_layout.name === '4 Player Control',
        undefined, {timeout: 8000});
        await page.locator('#game-back').click();
        await page.locator('#game-panel').waitFor({state:'hidden'});
        await page.waitForFunction(() => window.cr_getC2Runtime().running_layout.name === 'Menu');
        check((await observe()).fallback, 'Back unexpectedly exited the viewport fallback');
        await toggle.click();
        await confirmExit();
        await toggle.click();
        await page.keyboard.press('Escape');
        await confirmExit();
        return {fixture:'Native fullscreen methods unavailable on the game shell in cloud Chromium',
            wide, tall, keyboard:'P3 captured top-row 0 and cancelled the edit',
            canvasClick:'4 Player selected after letterboxing', exits:['button', 'Escape'], screenshots};
    } finally {
        await shell.evaluate(el => {
            delete el.requestFullscreen;
            delete el.webkitRequestFullscreen;
        });
        if (initialViewport) await page.setViewportSize(initialViewport);
    }
}

module.exports = {fullscreenFallback};
