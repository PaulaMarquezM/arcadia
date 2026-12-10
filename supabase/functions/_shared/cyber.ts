// Cyber threats for the PvE mode. They are not beaten with quizzes: each one
// disguises itself or resists normal attacks, and players have to IDENTIFY it
// in the arena and use the right counter.

export const THREAT_KINDS = ['phishing', 'malware', 'weakpass', 'vuln'] as const;
export type ThreatKind = (typeof THREAT_KINDS)[number];

export interface ThreatInfo {
  name: string;
  color: string;
  tell: string; // how to recognise it
  counter: string; // how to beat it
}

export const THREAT_INFO: Record<ThreatKind, ThreatInfo> = {
  phishing: {
    name: 'Phishing',
    color: '#4ad6ff',
    tell: 'Se disfraza de moneda o poción, pero parpadea con un anzuelo.',
    counter: 'Dispárale antes de tocarlo. Si lo agarras, te roba un objeto.',
  },
  malware: {
    name: 'Malware',
    color: '#7dff6a',
    tell: 'Se esconde en cofres infectados que chispean en verde.',
    counter: 'Dispara al cofre para revelarlo antes de abrirlo. Los bichos caen a balazos.',
  },
  weakpass: {
    name: 'Contraseña débil',
    color: '#ffd84a',
    tell: 'Un candado "1234" blindado: las balas rebotan.',
    counter: 'Písalo desde arriba o revienta con explosivos.',
  },
  vuln: {
    name: 'Vulnerabilidad',
    color: '#ff5ad0',
    tell: 'Una grieta con glitch en el piso que suelta bichos sin parar.',
    counter: 'Párate encima y mantén abajo para parcharla.',
  },
};
