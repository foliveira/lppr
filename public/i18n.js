// The page's words, in English and in European Portuguese. English is the default. A browser that lists Portuguese
// before English among its languages gets Portuguese. `?lang=pt` or `?lang=en` in the address chooses.
//
// The panel's fixed text is written in English in index.html. Every element there with `data-i18n` has its
// Portuguese in PAGE: a string for its text, or an object with `html` (text with links in it), `text`, and any
// attributes to set. What app.js writes as the page runs is in WORDS, in both languages.

export function chooseLanguage(languages = [], asked = null) {
	if (asked === 'en' || asked === 'pt') return asked
	for (const l of languages) {
		const main = String(l).toLowerCase().split('-')[0]
		if (main === 'pt' || main === 'en') return main
	}
	return 'en'
}

const browser = globalThis.navigator?.languages?.length ? globalThis.navigator.languages : [globalThis.navigator?.language].filter(Boolean)
export const lang = chooseLanguage(browser, new URLSearchParams(globalThis.location?.search || '').get('lang'))
// For numbers and the clock.
export const locale = lang === 'pt' ? 'pt-PT' : 'en-GB'

export const WORDS = {
	en: {
		calm: 'Calm',
		variable: 'Variable',
		gusts: ', gusts {n}',
		FEW: 'Few clouds',
		SCT: 'Scattered clouds',
		BKN: 'Broken clouds',
		OVC: 'Overcast',
		clear: 'Clear',
		unavailable: 'Unavailable',
		compass: 'N NE E SE S SW W NW',
		byWind: '{rwy} (by the wind)',
		runway: 'runway {name}',
		landed: 'Landed on {rwy}',
		takingOff: 'Taking off from {rwy}',
		onRunway: 'On the runway',
		parkedAt: 'Parked at stand {stand}',
		holding: 'Holding on {taxiway}',
		parked: 'Parked',
		taxiingOn: 'Taxiing on {taxiway}',
		taxiing: 'Taxiing',
		departing: 'Departing from {rwy}',
		final: 'On final for {rwy}',
		climbing: 'Climbing',
		descending: 'Descending',
		passing: 'Passing over',
		noCallsign: 'No Callsign',
		onGround: 'On the ground',
		unknown: 'Unknown',
		live: 'Live',
		lastHeard: 'Last heard {n} s ago',
		noMatch: 'Nothing in range matches "{q}".',
		noAircraft: 'No aircraft in range right now.',
		feedStale: 'The aircraft feed is not answering this server. Positions shown are old.',
		feedDown: 'The live aircraft feed is not answering. Retrying.',
		mapFailed: 'The map could not be loaded. Is the server running?',
		freight: 'Cargo',
		// The vessels: their AIS ship types, what they are doing, and the rest of what the vessel's page says.
		vtFishing: 'Fishing',
		vtTowing: 'Towing',
		vtDredging: 'Dredger',
		vtDiving: 'Diving',
		vtMilitary: 'Military',
		vtSailing: 'Sailing',
		vtPleasure: 'Pleasure craft',
		vtFast: 'High-speed craft',
		vtPilot: 'Pilot',
		vtRescue: 'Search and rescue',
		vtTug: 'Tug',
		vtTender: 'Port tender',
		vtAntiPollution: 'Anti-pollution',
		vtLaw: 'Law enforcement',
		vtMedical: 'Medical',
		vtPassenger: 'Passenger',
		vtCargo: 'Cargo',
		vtTanker: 'Tanker',
		vtOther: 'Other',
		vessel: 'Vessel',
		vsUnderWay: 'Under way',
		vsStopped: 'Stopped',
		vsAnchor: 'At anchor',
		vsMoored: 'Moored',
		vsAground: 'Aground',
		vsNotUnderCommand: 'Not under command',
		vsRestricted: 'Restricted in manoeuvre',
		vsConstrained: 'Constrained by draught',
		vsFishing: 'Fishing',
		vsSailing: 'Under sail',
		knots: '{n} kn',
		lastHeardMin: 'Last heard {n} min ago',
		noVessels: 'No vessels in range right now.',
		vesselsDown: 'The vessel feed is not answering right now.',
		aisStale: '{source}, not answering',
		madeira: 'Madeira',
		azores: 'Azores',
	},
	pt: {
		calm: 'Calmo',
		variable: 'Variável',
		gusts: ', rajadas {n}',
		FEW: 'Poucas nuvens',
		SCT: 'Nuvens dispersas',
		BKN: 'Muito nublado',
		OVC: 'Encoberto',
		clear: 'Limpo',
		unavailable: 'Indisponível',
		compass: 'N NE E SE S SO O NO',
		byWind: '{rwy} (pelo vento)',
		runway: 'pista {name}',
		landed: 'Aterrou na {rwy}',
		takingOff: 'A descolar da {rwy}',
		onRunway: 'Na pista',
		parkedAt: 'Estacionado na posição {stand}',
		holding: 'Parado em {taxiway}',
		parked: 'Estacionado',
		taxiingOn: 'A rolar em {taxiway}',
		taxiing: 'A rolar',
		departing: 'Descolou da {rwy}',
		final: 'Em final para a {rwy}',
		climbing: 'A subir',
		descending: 'A descer',
		passing: 'De passagem',
		noCallsign: 'Sem indicativo',
		onGround: 'No solo',
		unknown: 'Desconhecido',
		live: 'Ao vivo',
		lastHeard: 'Último sinal há {n} s',
		noMatch: 'Nada ao alcance corresponde a «{q}».',
		noAircraft: 'Nenhum avião ao alcance neste momento.',
		feedStale: 'A fonte dos aviões não está a responder a este servidor. As posições mostradas são antigas.',
		feedDown: 'A fonte dos aviões em tempo real não está a responder. A tentar de novo.',
		mapFailed: 'Não foi possível carregar o mapa. O servidor está a funcionar?',
		freight: 'Carga',
		vtFishing: 'Pesca',
		vtTowing: 'Reboque',
		vtDredging: 'Draga',
		vtDiving: 'Mergulho',
		vtMilitary: 'Militar',
		vtSailing: 'Veleiro',
		vtPleasure: 'Recreio',
		vtFast: 'Alta velocidade',
		vtPilot: 'Pilotos',
		vtRescue: 'Busca e salvamento',
		vtTug: 'Rebocador',
		vtTender: 'Apoio portuário',
		vtAntiPollution: 'Antipoluição',
		vtLaw: 'Fiscalização',
		vtMedical: 'Transporte médico',
		vtPassenger: 'Passageiros',
		vtCargo: 'Carga',
		vtTanker: 'Navio-tanque',
		vtOther: 'Outro',
		vessel: 'Embarcação',
		vsUnderWay: 'A navegar',
		vsStopped: 'Parado',
		vsAnchor: 'Fundeado',
		vsMoored: 'Atracado',
		vsAground: 'Encalhado',
		vsNotUnderCommand: 'Sem governo',
		vsRestricted: 'Capacidade de manobra reduzida',
		vsConstrained: 'Condicionado pelo calado',
		vsFishing: 'A pescar',
		vsSailing: 'À vela',
		knots: '{n} nós',
		lastHeardMin: 'Último sinal há {n} min',
		noVessels: 'Nenhuma embarcação ao alcance neste momento.',
		vesselsDown: 'A fonte das embarcações não está a responder neste momento.',
		aisStale: '{source}, sem resposta',
		madeira: 'Madeira',
		azores: 'Açores',
	},
}

// The words of one language: `say(key, { name: value })` fills in the {name}s.
export function wordsFor(language) {
	const words = WORDS[language] || WORDS.en
	return (key, vars = {}) => (words[key] ?? WORDS.en[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''))
}
export const t = wordsFor(lang)

const link = (href, text) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`

export const PAGE = {
	hud: { 'aria-label': 'Aeroporto e aviões' },
	subtitle: 'Aeroporto Francisco Sá Carneiro',
	labels: { 'aria-label': 'Mostrar nomes', title: 'Nomes (L)' },
	collapse: { 'aria-label': 'Recolher painel' },
	intro: 'Um pequeno modelo ao vivo do Aeroporto Francisco Sá Carneiro, no Porto. Os aviões, o tempo e a luz do dia são reais. Clique num avião para ver para onde vai.',
	search: { placeholder: 'Voo, matrícula ou embarcação', 'aria-label': 'Procurar um voo pelo indicativo ou pela matrícula, ou uma embarcação pelo nome, MMSI ou indicativo' },
	clock: 'Hora local',
	runway: 'Pista em uso',
	wind: 'Vento',
	weather: 'Meteorologia',
	inAir: 'No ar, por perto',
	onGround: 'No solo',
	aircraft: 'Aviões',
	trainsTitle: 'Comboios',
	trains: 'CP',
	metro: 'Metro',
	trainsNote: 'Os comboios da CP são estimados a partir dos horários, não seguidos em tempo real. Circulam segundo o padrão habitual de cada linha, por isso um comboio atrasado ou suprimido continua a aparecer à hora.',
	metroNote: 'Os veículos do Metro do Porto são estimados da mesma forma, a partir do intervalo habitual de cada linha. As etiquetas têm a letra da linha.',
	vesselsTitle: 'Embarcações',
	vesselsNote: 'As posições são mensagens AIS ao vivo, recebidas pela rede de estações do aisstream.io. Um navio fundeado ou atracado só envia a posição de poucos em poucos minutos.',
	acknowledgements: 'Agradecimentos',
	credits: {
		html: `<h3>Dados ao vivo</h3>
<ul>
<li>Posições dos aviões: ${link('https://adsb.fi', 'adsb.fi')} (para uso pessoal e não comercial), com ${link('https://adsb.lol', 'adsb.lol')} (ODbL) como alternativa. Ambos são alimentados por voluntários com recetores de rádio.</li>
<li>Rotas e dados dos aviões: ${link('https://www.adsbdb.com', 'adsbdb')}. As rotas vêm de uma lista feita pela comunidade e podem estar erradas.</li>
<li>Posições das embarcações: ${link('https://aisstream.io', 'aisstream.io')}, recebidas pela sua rede de estações AIS.</li>
<li>Meteorologia e METAR: ${link('https://aviationweather.gov', 'aviationweather.gov')}, do Aviation Weather Center da NOAA.</li>
<li>Dia e noite: a posição do sol, calculada no navegador com as fórmulas de baixa precisão do Astronomical Almanac.</li>
</ul>
<h3>O mapa</h3>
<ul>
<li>Dados do mapa © contribuidores do ${link('https://www.openstreetmap.org/copyright', 'OpenStreetMap')}, sob a ODbL, descarregados através da Overpass API. Daí vêm os edifícios, as estradas com as suas vias e limites de velocidade, as linhas férreas, as estações, o aeródromo e as árvores mapeadas.</li>
<li>Altitude do terreno: ${link('https://github.com/tilezen/joerd/blob/master/docs/attribution.md', 'Mapzen Terrain Tiles')} na AWS, produzidas com dados e informação Copernicus financiados pela União Europeia (camadas EU-DEM); SRTM e GMTED2010 cortesia do U.S. Geological Survey; ETOPO1 da NOAA.</li>
<li>Tamanhos dos aviões: a envergadura e o comprimento publicados de cada tipo de avião.</li>
</ul>
<h3>Estimado ou inventado</h3>
<ul>
<li>Os comboios e os veículos do Metro são estimados a partir dos horários habituais da CP e do Metro do Porto. Ninguém os segue, por isso um comboio atrasado ou suprimido continua a aparecer à hora.</li>
<li>Os carros nas estradas são inventados. O seu número e velocidade seguem o trânsito habitual do Porto a essa hora, não o de hoje.</li>
<li>A maior parte das árvores nos parques e matas é plantada pela página, tal como os equipamentos no telhado do terminal.</li>
<li>Quando o OpenStreetMap não tem a altura de um edifício, a altura é estimada a partir do seu tipo e tamanho.</li>
<li>Os edifícios conhecidos, os do aeroporto e as estações são desenhos feitos para este site. Estão onde estão os edifícios reais, mas os pormenores são aproximados.</li>
<li>Os aviões são desenhados a partir de algumas formas genéricas, pintados com versões simplificadas das cores da sua companhia.</li>
<li>As embarcações são modelos simples. O tipo, o tamanho, o calado e as luzes seguem o que elas comunicam; as formas, as cores e a carga são inventadas, e entre duas mensagens AIS andam em linha reta.</li>
<li>As colinas são desenhadas 1,3 vezes mais altas do que são, e as margens do Douro um pouco mais suaves.</li>
<li>O logótipo é um desenho simples a partir do brasão do Porto.</li>
</ul>
<h3>Inspiração</h3>
<p>A ideia vem do ${link('https://tinysfo.com', 'TinySFO')}, que faz o mesmo para São Francisco. O Live LPPR é irmão do ${link('https://lppt.live', 'Live LPPT')}, o mesmo modelo para Lisboa.</p>
<p>Não usar para navegação.</p>`,
	},
	madeBy: {
		html: `Feito por ${link('https://github.com/foliveira', 'Fabio Oliveira')}. O ${link('https://github.com/foliveira/lppr', 'código está no GitHub')} sob a ${link('https://github.com/foliveira/lppr/blob/main/LICENSE', 'EUPL 1.2')}.`,
	},
	back: { 'aria-label': 'Voltar ao aeroporto' },
	follow: { 'aria-label': 'Seguir este avião', title: 'Seguir' },
	pType: 'Avião',
	pReg: 'Matrícula',
	pOwner: 'Operador',
	pAlt: 'Altitude',
	pGs: 'Velocidade no solo',
	pVs: 'Velocidade vertical',
	pHdg: 'Rumo',
	pSquawk: 'Squawk',
	vesselBack: { 'aria-label': 'Voltar ao mapa' },
	vesselFollow: { 'aria-label': 'Seguir esta embarcação', title: 'Seguir' },
	vType: 'Tipo',
	vFlag: 'Bandeira',
	vDest: 'Destino',
	vSog: 'Velocidade',
	vCog: 'Rumo',
	vHdg: 'Proa',
	vSize: 'Dimensões',
	vDraught: 'Calado',
	vCallsign: 'Indicativo de chamada',
	welcome: { 'aria-label': 'A carregar o mapa' },
}

// Puts the page's fixed text in the language chosen. English is already there.
export function translatePage(doc, language = lang) {
	if (language === 'en') return
	doc.documentElement.lang = 'pt-PT'
	for (const el of doc.querySelectorAll('[data-i18n]')) {
		const entry = PAGE[el.dataset.i18n]
		if (entry === undefined) continue
		if (typeof entry === 'string') {
			el.textContent = entry
			continue
		}
		for (const [name, value] of Object.entries(entry)) {
			if (name === 'html') el.innerHTML = value
			else if (name === 'text') el.textContent = value
			else el.setAttribute(name, value)
		}
	}
}
