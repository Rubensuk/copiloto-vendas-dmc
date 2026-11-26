import Papa from 'papaparse';

export default async function handler(req, res) {
    try {
        // urlPortf (1IHbn...): Planilha de Portfólio / Metas de Volume / Mix de SKUs
        const urlPortf = 'https://docs.google.com/spreadsheets/d/1IHbnIjofO3ozVBrywfb4bzGUsktE3Fu0/export?format=csv&gid=378465162';
        
        // urlExec (1xiDa...): Planilha Mestre de Clientes / Execução Score 5 / Comodato / Trade / Faturamento
        const urlExec = 'https://docs.google.com/spreadsheets/d/1xiDaCjqnlurP-YKXH3RYohyVL-bT1G3K/export?format=csv&gid=1748584987';
        
        // Faz o download das duas planilhas em paralelo
        const [resPortf, resExec] = await Promise.all([
            fetch(urlPortf),
            fetch(urlExec)
        ]);
        
        if (!resPortf.ok || !resExec.ok) {
            return res.status(500).json({ error: 'Erro ao acessar planilhas no Google Drive' });
        }
        
        let csvPortf = await resPortf.text();
        let csvExec = await resExec.text();
        
        // --- 1. TRATAMENTO DE CABEÇALHOS DUPLICADOS DO PORTFÓLIO (csvPortf) ---
        let linesPortf = csvPortf.split(/\r?\n/);
        if (linesPortf.length > 0) {
            let headers = linesPortf[0].split(',');
            // Âncoras por nome (resiste a colunas inseridas/removidas na planilha).
            // HE começa em "SPT 600" (17 colunas); CORE começa em "AP 600" (21 colunas).
            // Fallback: posições antigas (20 e 37).
            const cleanH = headers.map(h => (h || '').trim().replace(/^["']|["']$/g, '').toUpperCase());
            const idxCore = cleanH.indexOf('AP 600');
            const idxHE = cleanH.indexOf('SPT 600');
            const coreStart = idxCore >= 0 ? idxCore : 37;
            const heStart = (idxHE >= 0 && idxHE < coreStart) ? idxHE : coreStart - 17;
            for(let i = heStart; i < coreStart; i++) {
                if(headers[i]) {
                    let clean = headers[i].trim().replace(/^["']|["']$/g, '');
                    headers[i] = clean ? `HE_${clean}` : headers[i];
                }
            }
            for(let i = coreStart; i < coreStart + 21; i++) {
                if(headers[i]) {
                    let clean = headers[i].trim().replace(/^["']|["']$/g, '');
                    headers[i] = clean ? `CORE_${clean}` : headers[i];
                }
            }
            linesPortf[0] = headers.join(',');
            csvPortf = linesPortf.join('\n');
        }
        
        // --- 2. PARSE DAS PLANILHAS ---
        const parsedPortf = Papa.parse(csvPortf, { header: true, skipEmptyLines: true });
        const parsedExec = Papa.parse(csvExec, { header: true, skipEmptyLines: true });
        
        function normChave(val) {
            if (!val) return '';
            let s = String(val).trim().replace(/^["']|["']$/g, '');
            s = s.replace(/\.0+$/, '');
            return s.trim();
        }

        function normNome(val) {
            if (!val) return '';
            return String(val).trim().toUpperCase().replace(/["']/g, '').replace(/\s+/g, ' ');
        }

        const parseNum = (v) => {
            if (!v) return 0;
            let s = String(v).replace(/\s/g, '').replace(/^R\$/i, '').trim();
            if (s.includes(',') && s.includes('.')) {
                s = s.replace(/\./g, '').replace(',', '.');
            } else if (s.includes(',')) {
                s = s.replace(',', '.');
            } else if (s.includes('.')) {
                const parts = s.split('.');
                if (parts.length === 2 && parts[1].length === 3) {
                    s = parts[0] + parts[1];
                }
            }
            const n = parseFloat(s);
            return isNaN(n) ? 0 : n;
        };

        // Indexar Portfólio por chave e por nome
        const dictPortf = {};
        const dictPortfByNome = {};

        for (const row of parsedPortf.data) {
            const rawChave = row['CHAVE PDV'] || row['CHAVE'] || row['COD_PDV'] || row['COD PDV'];
            if (rawChave !== undefined && rawChave !== null) {
                const trimmed = String(rawChave).trim();
                const cleanQuotes = trimmed.replace(/^["']|["']$/g, '');
                const norm = normChave(trimmed);
                if (trimmed) dictPortf[trimmed] = row;
                if (cleanQuotes) dictPortf[cleanQuotes] = row;
                if (norm) dictPortf[norm] = row;
            }
            const rawNome = row['NOME PDV'] || row['NOME'] || row['CLIENTE'] || row['RAZAO SOCIAL'];
            if (rawNome) {
                const nn = normNome(rawNome);
                if (nn) dictPortfByNome[nn] = row;
            }
        }
        
        const portfHeaders = parsedPortf.meta.fields || [];
        const execHeaders = parsedExec.meta.fields || [];
        const ignoreHeaders = ['CHAVE PDV', 'NOME PDV', 'GEO', 'RN', 'COMERCIAL', 'OPERAÇÃO', 'GV', 'VISITA', 'BASE', 'id_ano_mes'];
        
        const processedChaves = new Set();
        const finalRows = [];

        // --- 3. UNIFICAÇÃO COM BASE MESTRE DE EXECUÇÃO (202 CLIENTES OFICIAIS) ---
        for (const row of parsedExec.data) {
            const rawChave = row['CHAVE PDV'] || row['COD_PDV'] || row['COD PDV'];
            const chave = rawChave ? String(rawChave).trim() : null;
            const norm = chave ? normChave(chave) : null;
            const rawNome = row['NOME PDV'] || row['CLIENTE'];
            const nn = rawNome ? normNome(rawNome) : null;

            if (norm) processedChaves.add(norm);

            // Busca os dados de Portfólio correspondentes por Chave ou Nome
            const portfData = chave ? (dictPortf[chave] || dictPortf[norm] || dictPortf[chave.replace(/^["']|["']$/g, '')]) : (nn ? dictPortfByNome[nn] : null);
            
            if (portfData) {
                for (const h of portfHeaders) {
                    const cleanH = h.replace(/["']/g, '').trim();
                    if (!ignoreHeaders.includes(cleanH) && !ignoreHeaders.includes(h)) {
                        const val = portfData[h] !== undefined ? portfData[h] : portfData[cleanH];
                        row[cleanH] = val !== undefined && val !== null ? val : '';
                    }
                }
            }

            // Normalização explícita dos campos vitais de execução e trade
            const camposVitais = ['COOLERS', 'MAT TRADE', 'MENU & PTC', 'MENU', 'DIG COUP', 'VISITAÇÃO', 'QTDE VISITAS', 'PTs', 'COMPR', 'CERV (TEND)', 'HE (TEND)'];
            for (const cv of camposVitais) {
                if (row[cv] === undefined || row[cv] === null) {
                    row[cv] = '';
                }
            }

            // Normalização de Faturamento (Meta, Real, Gap, Possui Task)
            const metaVal = (row['META TASK'] !== undefined && row['META TASK'] !== null && String(row['META TASK']).trim() !== '') 
                ? String(row['META TASK']).trim() 
                : (row['META'] || (portfData && portfData['META TASK']) || '');

            const realVal = (row['REAL TASK'] !== undefined && row['REAL TASK'] !== null && String(row['REAL TASK']).trim() !== '') 
                ? String(row['REAL TASK']).trim() 
                : (row['REAL'] || (portfData && portfData['REAL TASK']) || '');

            const metaNum = parseNum(metaVal);
            const realNum = parseNum(realVal);
            const gapCalc = Math.max(0, metaNum - realNum);

            const gapVal = (row['GAP TASK'] !== undefined && row['GAP TASK'] !== null && String(row['GAP TASK']).trim() !== '')
                ? String(row['GAP TASK']).trim()
                : (row['GAP'] || (metaNum > 0 ? String(gapCalc) : '0'));

            row['META TASK'] = metaVal;
            row['META'] = metaVal;
            row['REAL TASK'] = realVal;
            row['REAL'] = realVal;
            row['GAP TASK'] = gapVal;
            row['GAP'] = gapVal;

            const possuiVal = (row['POSSUI TASK'] !== undefined && row['POSSUI TASK'] !== null && String(row['POSSUI TASK']).trim() !== '')
                ? String(row['POSSUI TASK']).trim()
                : ((metaNum > 0 || realNum > 0) ? 'S' : '');

            row['POSSUI TASK'] = possuiVal;

            finalRows.push(row);
        }

        // --- 4. OUTER JOIN: Inclui qualquer PDV que esteja no Portfólio caso não estivesse em Execução ---
        for (const row of parsedPortf.data) {
            const rawChave = row['CHAVE PDV'];
            const norm = rawChave ? normChave(rawChave) : null;
            if (norm && !processedChaves.has(norm)) {
                processedChaves.add(norm);
                finalRows.push(row);
            }
        }

        // --- 5. MONTAGEM DO CABEÇALHO UNIFICADO COMPLETO ---
        const allFieldsSet = new Set(parsedExec.meta.fields || []);
        portfHeaders.forEach(f => {
            const clean = f.replace(/["']/g, '').trim();
            if (!ignoreHeaders.includes(clean)) allFieldsSet.add(clean);
        });
        ['COOLERS', 'MAT TRADE', 'MENU & PTC', 'MENU', 'DIG COUP', 'VISITAÇÃO', 'QTDE VISITAS', 'PTs', 'COMPR', 'CERV (TEND)', 'HE (TEND)', 'META TASK', 'META', 'REAL TASK', 'REAL', 'GAP TASK', 'GAP', 'POSSUI TASK', 'INTEIRA', 'RGB', '600', 'LN', 'LN ZERO', 'LITRINHO', 'LITRO', 'BATEU META'].forEach(f => allFieldsSet.add(f));

        const finalCsv = Papa.unparse({
            fields: Array.from(allFieldsSet),
            data: finalRows
        });
        
        // --- 6. TRAVAS DE SEGURANÇA (não alteram o CSV; apenas sinalizam no cabeçalho e no log) ---
        const warnings = [];
        const REQUIRED = [
            'HE_SPT 600', 'HE_STL 600', 'HE_OUTROS 600', 'HE_COR LN', 'HE_OUTROS LN', 'HE_OUTROS LN ZERO',
            'CORE_AP 600', 'CORE_BC 600', 'CORE_SK 600', 'CORE_OUTROS 600',
            'CORE_AP 300', 'CORE_OUTROS 300', 'CORE_AP 1000', 'CORE_OUTROS 1000',
            'PTs', 'COOLERS', 'META TASK', 'REAL TASK'
        ];
        const missingCols = REQUIRED.filter(c => !allFieldsSet.has(c));
        if (missingCols.length) warnings.push(`colunas-ausentes:${missingCols.join('|')}`);
        // Prefixo trocado (ex.: AP 600 do Core virando HE_AP 600) indica deslocamento de colunas na planilha
        if (allFieldsSet.has('HE_AP 600') || allFieldsSet.has('HE_BC 600') || allFieldsSet.has('CORE_COR 600')) warnings.push('prefixo-HE/CORE-trocado');
        if (finalRows.length < parsedExec.data.length) warnings.push(`pdvs-perdidos:${parsedExec.data.length - finalRows.length}`);
        if (finalRows.length < 50) warnings.push(`poucos-pdvs:${finalRows.length}`);
        if (warnings.length) {
            console.error('[ALERTA INTEGRIDADE PLANILHA]', warnings.join(' ; '));
            res.setHeader('X-Data-Warnings', warnings.join(';').slice(0, 500));
        }
        res.setHeader('X-Data-Rows', String(finalRows.length));

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.status(200).send(finalCsv);
    } catch (error) {
        console.error('Erro na API:', error);
        res.status(500).json({ error: 'Erro interno no servidor' });
    }
}
