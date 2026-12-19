// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

(() => {
    if (!document.querySelector('.mermaid')) return;

    const root = document.documentElement;
    const isDark = () => root.matches('.ayu, .navy, .coal');
    const dark = isDark();
    mermaid.initialize({ startOnLoad: true, theme: dark ? 'dark' : 'default' });

    // Mermaid renders colors into the SVG. Follow the active theme, not the picker button IDs.
    new MutationObserver(() => {
        if (isDark() !== dark) window.location.reload();
    }).observe(root, { attributeFilter: ['class'] });
})();
