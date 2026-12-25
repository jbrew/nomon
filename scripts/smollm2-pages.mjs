// The lab's keyboards as pages that guess with SmolLM2. Each page has a list of where its modules are, and in the copy
// kit/smollm2-client.mjs takes the place of the client of the lab's server.
export const PAGES = {'html/oneclick.html': 'html/oneclick-smollm2.html', 'html/rowcol.html': 'html/rowcol-smollm2.html'};

const CLIENT = '../js/oneclick/vendor/textslinger/client.mjs';

export function withSmolLM2(html) {
    const map = html.match(/(type="importmap">)([^<]+)(<\/script>)/), list = JSON.parse(map?.[2] ?? '{}');
    if (!list.imports?.[CLIENT]) throw new Error(`The page doesn't list ${CLIENT}`);
    list.imports[CLIENT] = '../kit/smollm2-client.mjs';
    return html.replace(map[0], () => `${map[1]}\n${JSON.stringify(list, null, 4)}\n${map[3]}`);
}
