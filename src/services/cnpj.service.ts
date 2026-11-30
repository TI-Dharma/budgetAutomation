import axios from 'axios';
import { env } from '../config/env';
import { fiscalCacheService } from './fiscal-cache.service';

export type FiscalValidationSource =
  | 'CNPJA_CCC'
  | 'INFOSIMPLES_CCC'
  | 'CNPJA_OPEN'
  | 'CNPJ_WS';

export interface CnpjFiscalInfo {
  cnpj: string;
  uf: string;
  stateRegistrations: any[];
  isExempt: boolean;
  indIEDest: '1' | '2' | '9';
  stateRegistration: string;
  cnaePrincipal: string | null;
  cnaesSecundarios: string[];
  isSimples: boolean | null;
  isMei: boolean | null;
  isConstructionCivil: boolean;
  fiscalSource: FiscalValidationSource;
  fromCache?: boolean;
  /** Dados cadastrais retornados pela API (úteis para cadastro automático na SA1 via MATA030) */
  companyDetails: {
    legalName?: string;
    tradeName?: string;
    email?: string;
    phone?: string;
    address?: string;
    neighborhood?: string;
    city?: string;
    cityIbgeCode?: string;
    state?: string;
    zipCode?: string;
    stateRegistration?: string;
  };
}

interface NormalizedRegistration {
  number: string;
  state: string;
  active: boolean;
}

interface MappedProviderPayload {
  uf: string;
  cnaePrincipal: string | null;
  cnaesSecundarios: string[];
  isSimples: boolean | null;
  isMei: boolean | null;
  rawRegistrations: any[];
  normalizedRegistrations: NormalizedRegistration[];
  companyDetails: CnpjFiscalInfo['companyDetails'];
}

const CNPJA_PAID_API_URL = 'https://api.cnpja.com/office';
const INFOSIMPLES_CCC_API_URL = 'https://api.infosimples.com/api/v2/consultas/sefaz/ccc';

/**
 * Verifica se o CNAE pertence às divisões 41, 42 ou 43 (Construção Civil),
 * cuja empresa pode possuir IE estadual, mas é legalmente Não Contribuinte de ICMS.
 */
export function isConstructionCivilCnae(code?: string | null): boolean {
  const digits = String(code || '').replace(/\D/g, '');
  if (digits.length < 2) return false;
  return digits.startsWith('41') || digits.startsWith('42') || digits.startsWith('43');
}

function formatCnaeDigits(raw: unknown): string {
  return String(raw ?? '').replace(/\D/g, '');
}

function parseBooleanFlag(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const norm = value.trim().toLowerCase();
    if (norm === 'sim' || norm === 'true' || norm === 's') return true;
    if (norm === 'nao' || norm === 'não' || norm === 'false' || norm === 'n') return false;
  }
  return null;
}

function mapCnaesList(rawList: unknown, extractCode: (item: any) => string): string[] {
  if (!Array.isArray(rawList)) return [];
  const codes: string[] = [];
  for (const item of rawList) {
    const code = extractCode(item);
    if (code) codes.push(code);
  }
  return codes;
}

/**
 * Aplica a regra fiscal definitiva com filtro estrito por UF do estabelecimento + IE ativa
 * + exceção legal de Construção Civil (CNAEs iniciados com 41, 42 ou 43).
 */
export function evaluateFiscalStatus(params: {
  uf: string;
  cnaePrincipal: string | null;
  registrations: NormalizedRegistration[];
}): {
  isExempt: boolean;
  indIEDest: '1' | '2' | '9';
  stateRegistration: string;
  isConstructionCivil: boolean;
} {
  const targetUf = String(params.uf || '').trim().toUpperCase();
  const activeInUf = params.registrations.filter(
    (reg) => reg.state === targetUf && reg.active && reg.number.length > 0
  );
  const activeIe = activeInUf[0]?.number || null;
  const isConstructionCivil = isConstructionCivilCnae(params.cnaePrincipal);

  if (isConstructionCivil) {
    return {
      isExempt: true,
      indIEDest: '9',
      stateRegistration: activeIe || 'ISENTO',
      isConstructionCivil: true,
    };
  }

  if (activeIe) {
    return {
      isExempt: false,
      indIEDest: '1',
      stateRegistration: activeIe,
      isConstructionCivil: false,
    };
  }

  return {
    isExempt: true,
    indIEDest: '9',
    stateRegistration: 'ISENTO',
    isConstructionCivil: false,
  };
}

function isInfosimplesIeActive(record: any): boolean {
  if (typeof record?.habilitada === 'boolean') return record.habilitada;
  if (typeof record?.ativo === 'boolean') return record.ativo;
  if (typeof record?.enabled === 'boolean') return record.enabled;

  const rawSit = String(
    record?.situacao_ie ||
      record?.situacao_cadastral ||
      record?.situacao ||
      record?.status ||
      ''
  )
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();

  if (!rawSit) return false;
  if (
    rawSit.includes('NAO HABILIT') ||
    rawSit.includes('INABILIT') ||
    rawSit.includes('BAIXAD') ||
    rawSit.includes('CANCEL') ||
    rawSit.includes('SUSPENS') ||
    rawSit.includes('INAPT') ||
    rawSit.includes('NULA')
  ) {
    return false;
  }

  return rawSit.includes('HABILIT') || rawSit.includes('ATIV');
}

/**
 * Consulta fiscal e cadastral de CNPJ/IE com:
 * 1. Cache local persistente (`data/fiscal-cache.json`) com TTL configurável.
 * 2. Consulta em tempo real no CCC via API autenticada (`cnpja` ou `infosimples`) quando `CCC_API_TOKEN` estiver definido.
 * 3. Modo gratuito / fallback automático via `open.cnpja.com` e `publica.cnpj.ws`.
 * 4. Filtro estrito por UF do estabelecimento + IE ativa + regra de Construção Civil (CNAE 41/42/43).
 */
export class CnpjService {
  private mapCnpjaOfficeResponse(data: any, cleanCnpj: string, label: string): MappedProviderPayload {
    const addr = data?.address || {};
    const uf = addr?.state ? String(addr.state).trim().toUpperCase() : '';
    if (!uf) {
      throw new Error(`A API ${label} não retornou a UF para o CNPJ ${cleanCnpj}.`);
    }

    const street = addr?.street ? String(addr.street).trim() : '';
    const number = addr?.number ? String(addr.number).trim() : '';
    const fullAddress = [street, number].filter(Boolean).join(', ');

    const fullIbge = addr?.municipality ? String(addr.municipality).replace(/\D/g, '') : '';
    const protheusCityCode = fullIbge.length === 7 ? fullIbge.slice(2) : undefined;

    const firstPhone = Array.isArray(data?.phones) ? data.phones[0] : undefined;
    const phone =
      firstPhone?.area && firstPhone?.number
        ? `${String(firstPhone.area).replace(/\D/g, '')}${String(firstPhone.number).replace(/\D/g, '')}`
        : undefined;

    const firstEmail = Array.isArray(data?.emails) ? data.emails[0]?.address : undefined;

    const mainCode = formatCnaeDigits(data?.mainActivity?.id) || null;
    const secondaryCodes = mapCnaesList(data?.sideActivities, (item) => formatCnaeDigits(item?.id));

    const rawRegistrations: any[] = Array.isArray(data?.registrations) ? data.registrations : [];
    const normalizedRegistrations: NormalizedRegistration[] = rawRegistrations.map((reg) => ({
      number: reg?.number ? String(reg.number).trim() : '',
      state: reg?.state ? String(reg.state).trim().toUpperCase() : '',
      active: reg?.enabled === true,
    }));

    return {
      uf,
      cnaePrincipal: mainCode,
      cnaesSecundarios: secondaryCodes,
      isSimples: parseBooleanFlag(data?.company?.simples?.optant),
      isMei: parseBooleanFlag(data?.company?.simei?.optant),
      rawRegistrations,
      normalizedRegistrations,
      companyDetails: {
        legalName: data?.company?.name ? String(data.company.name).trim() : undefined,
        tradeName: data?.alias ? String(data.alias).trim() : undefined,
        email: firstEmail ? String(firstEmail).trim() : undefined,
        phone,
        address: fullAddress || undefined,
        neighborhood: addr?.district ? String(addr.district).trim() : undefined,
        city: addr?.city ? String(addr.city).trim().toUpperCase() : undefined,
        cityIbgeCode: protheusCityCode,
        state: uf,
        zipCode: addr?.zip ? String(addr.zip).replace(/\D/g, '') : undefined,
      },
    };
  }

  private mapCnpjWsResponse(data: any, cleanCnpj: string): MappedProviderPayload {
    const est = data?.estabelecimento;
    const uf = est?.estado?.sigla ? String(est.estado.sigla).trim().toUpperCase() : '';
    if (!uf) {
      throw new Error(`A API publica.cnpj.ws não retornou a UF para o CNPJ ${cleanCnpj}.`);
    }

    const street = [est?.tipo_logradouro, est?.logradouro].filter(Boolean).join(' ').trim();
    const number = est?.numero ? String(est.numero).trim() : '';
    const fullAddress = [street, number].filter(Boolean).join(', ');

    const fullIbge = est?.cidade?.ibge_id ? String(est.cidade.ibge_id).replace(/\D/g, '') : '';
    const protheusCityCode = fullIbge.length === 7 ? fullIbge.slice(2) : undefined;
    const phone = est?.ddd1 && est?.telefone1 ? `${est.ddd1}${est.telefone1}` : undefined;

    const rawMain = est?.atividade_principal;
    const mainCode = formatCnaeDigits(rawMain?.subclasse || rawMain?.id) || null;
    const secondaryCodes = mapCnaesList(est?.atividades_secundarias, (item) =>
      formatCnaeDigits(item?.subclasse || item?.id)
    );

    const simplesObj = data?.simples;
    const isSimples = parseBooleanFlag(simplesObj?.optante ?? simplesObj?.simples);
    const isMei = parseBooleanFlag(simplesObj?.mei);

    const rawRegistrations: any[] = Array.isArray(est?.inscricoes_estaduais)
      ? est.inscricoes_estaduais
      : [];
    const normalizedRegistrations: NormalizedRegistration[] = rawRegistrations.map((ie) => ({
      number: ie?.inscricao_estadual ? String(ie.inscricao_estadual).trim() : '',
      state: ie?.estado?.sigla ? String(ie.estado.sigla).trim().toUpperCase() : '',
      active: ie?.ativo !== false,
    }));

    return {
      uf,
      cnaePrincipal: mainCode,
      cnaesSecundarios: secondaryCodes,
      isSimples,
      isMei,
      rawRegistrations,
      normalizedRegistrations,
      companyDetails: {
        legalName: data?.razao_social ? String(data.razao_social).trim() : undefined,
        tradeName: est?.nome_fantasia ? String(est.nome_fantasia).trim() : undefined,
        email: est?.email ? String(est.email).trim() : undefined,
        phone,
        address: fullAddress || undefined,
        neighborhood: est?.bairro ? String(est.bairro).trim() : undefined,
        city: est?.cidade?.nome ? String(est.cidade.nome).trim().toUpperCase() : undefined,
        cityIbgeCode: protheusCityCode,
        state: uf,
        zipCode: est?.cep ? String(est.cep).replace(/\D/g, '') : undefined,
      },
    };
  }

  private mapInfosimplesCccResponse(body: any, cleanCnpj: string): MappedProviderPayload {
    if (body?.code !== 200 || !body?.data) {
      const codeMsg = body?.code_message || body?.message || 'Resposta inválida da API Infosimples';
      throw new Error(`Infosimples CCC retornou code=${body?.code}: ${codeMsg}`);
    }

    const entries: any[] = Array.isArray(body.data) ? body.data : [body.data];
    if (entries.length === 0) {
      throw new Error(`Infosimples CCC retornou lista vazia para o CNPJ ${cleanCnpj}.`);
    }

    const first = entries[0] || {};
    const nestedRegs: any[] = Array.isArray(first?.ocorrencias)
      ? first.ocorrencias
      : Array.isArray(first?.inscricoes_estaduais)
        ? first.inscricoes_estaduais
        : entries;

    const ufRaw =
      first?.uf_estabelecimento ||
      first?.uf ||
      nestedRegs[0]?.uf ||
      '';
    const uf = String(ufRaw).trim().toUpperCase();
    if (!uf) {
      throw new Error(`Infosimples CCC não retornou a UF do estabelecimento para ${cleanCnpj}.`);
    }

    const normalizedRegistrations: NormalizedRegistration[] = nestedRegs
      .map((reg) => ({
        number: String(reg?.ie || reg?.inscricao_estadual || reg?.numero || '').trim(),
        state: String(reg?.uf || reg?.estado || uf).trim().toUpperCase(),
        active: isInfosimplesIeActive(reg),
      }))
      .filter((reg) => reg.number.length > 0 || reg.state.length === 2);

    const activeMatch =
      nestedRegs.find((reg) => String(reg?.uf || '').trim().toUpperCase() === uf && isInfosimplesIeActive(reg)) ||
      first;

    const cnaePrincipal =
      formatCnaeDigits(
        activeMatch?.cnae_principal ||
          activeMatch?.cnae_principal_codigo ||
          first?.cnae_principal ||
          first?.cnae
      ) || null;

    const street = [activeMatch?.logradouro || first?.logradouro, activeMatch?.numero || first?.numero]
      .filter(Boolean)
      .join(', ');

    return {
      uf,
      cnaePrincipal,
      cnaesSecundarios: [],
      isSimples: parseBooleanFlag(first?.simples_nacional ?? activeMatch?.simples_nacional),
      isMei: parseBooleanFlag(first?.mei ?? activeMatch?.mei),
      rawRegistrations: nestedRegs,
      normalizedRegistrations,
      companyDetails: {
        legalName: (activeMatch?.razao_social || first?.razao_social || first?.nome_empresarial)
          ? String(activeMatch?.razao_social || first?.razao_social || first?.nome_empresarial).trim()
          : undefined,
        tradeName: (activeMatch?.nome_fantasia || first?.nome_fantasia)
          ? String(activeMatch?.nome_fantasia || first?.nome_fantasia).trim()
          : undefined,
        address: street || undefined,
        neighborhood: (activeMatch?.bairro || first?.bairro)
          ? String(activeMatch?.bairro || first?.bairro).trim()
          : undefined,
        city: (activeMatch?.municipio || first?.municipio)
          ? String(activeMatch?.municipio || first?.municipio).trim().toUpperCase()
          : undefined,
        state: uf,
        zipCode: (activeMatch?.cep || first?.cep)
          ? String(activeMatch?.cep || first?.cep).replace(/\D/g, '')
          : undefined,
      },
    };
  }

  private async queryPaidCcc(
    cleanCnpj: string
  ): Promise<{ payload: MappedProviderPayload; source: 'CNPJA_CCC' | 'INFOSIMPLES_CCC' }> {
    if (env.CCC_API_PROVIDER === 'cnpja') {
      const url = `${CNPJA_PAID_API_URL}/${cleanCnpj}?registrations=BR&simples=true`;
      console.log(`[CnpjService] GET ${url} (CCC CNPJá em tempo real)`);
      const { data } = await axios.get(url, {
        timeout: 20000,
        headers: {
          Authorization: env.CCC_API_TOKEN,
        },
      });
      return {
        payload: this.mapCnpjaOfficeResponse(data, cleanCnpj, 'api.cnpja.com'),
        source: 'CNPJA_CCC',
      };
    }

    console.log(`[CnpjService] POST ${INFOSIMPLES_CCC_API_URL} (CCC Infosimples em tempo real)`);
    const { data } = await axios.post(
      INFOSIMPLES_CCC_API_URL,
      {
        token: env.CCC_API_TOKEN,
        cnpj: cleanCnpj,
      },
      { timeout: 25000 }
    );

    const payload = this.mapInfosimplesCccResponse(data, cleanCnpj);

    // Enriquece campos cadastrais auxiliares (IBGE, CNAE secundário, Simples/MEI) se não vieram no CCC Infosimples
    if (!payload.companyDetails.cityIbgeCode || payload.isSimples === null || !payload.cnaePrincipal) {
      try {
        const aux = await this.queryFreeApis(cleanCnpj);
        payload.cnaePrincipal = payload.cnaePrincipal || aux.payload.cnaePrincipal;
        payload.cnaesSecundarios =
          payload.cnaesSecundarios.length > 0 ? payload.cnaesSecundarios : aux.payload.cnaesSecundarios;
        payload.isSimples = payload.isSimples ?? aux.payload.isSimples;
        payload.isMei = payload.isMei ?? aux.payload.isMei;
        payload.companyDetails = {
          ...aux.payload.companyDetails,
          ...payload.companyDetails,
          cityIbgeCode: payload.companyDetails.cityIbgeCode || aux.payload.companyDetails.cityIbgeCode,
          email: payload.companyDetails.email || aux.payload.companyDetails.email,
          phone: payload.companyDetails.phone || aux.payload.companyDetails.phone,
        };
      } catch {
        // Falha no enriquecimento auxiliar não invalida a resposta autoritativa do CCC Infosimples
      }
    }

    return {
      payload,
      source: 'INFOSIMPLES_CCC',
    };
  }

  private async queryFreeApis(
    cleanCnpj: string
  ): Promise<{ payload: MappedProviderPayload; source: 'CNPJA_OPEN' | 'CNPJ_WS' }> {
    const openUrl = `${env.CNPJA_OPEN_API_URL}/${cleanCnpj}`;
    console.log(`[CnpjService] GET ${openUrl}`);

    try {
      const { data } = await axios.get(openUrl, { timeout: 15000 });
      return {
        payload: this.mapCnpjaOfficeResponse(data, cleanCnpj, 'open.cnpja.com'),
        source: 'CNPJA_OPEN',
      };
    } catch (openErr: any) {
      const status = openErr?.response?.status;
      if (status === 404) {
        throw new Error(`CNPJ ${cleanCnpj} não encontrado na API open.cnpja.com.`);
      }

      console.warn(
        `[CnpjService] Falha/rate-limit na open.cnpja.com (${
          status ? `HTTP ${status}` : openErr?.message
        }). Acionando fallback via publica.cnpj.ws...`
      );

      const wsUrl = `${env.CNPJ_API_URL}${cleanCnpj}`;
      console.log(`[CnpjService] GET ${wsUrl}`);
      try {
        const { data } = await axios.get(wsUrl, { timeout: 15000 });
        return {
          payload: this.mapCnpjWsResponse(data, cleanCnpj),
          source: 'CNPJ_WS',
        };
      } catch (wsErr: any) {
        if (wsErr?.response?.status === 429) {
          throw new Error(
            'Limite de consultas das APIs públicas de CNPJ atingido (HTTP 429). Aguarde 1 minuto ou configure CCC_API_TOKEN.'
          );
        }
        if (wsErr?.response?.status === 404) {
          throw new Error(`CNPJ ${cleanCnpj} não encontrado na API pública de CNPJ.`);
        }
        throw wsErr;
      }
    }
  }

  public async getFiscalInfo(cnpj: string): Promise<CnpjFiscalInfo> {
    const cleanCnpj = String(cnpj || '').replace(/\D/g, '');
    if (cleanCnpj.length !== 14) {
      throw new Error(`CNPJ inválido: "${cnpj}". Informe 14 dígitos numéricos.`);
    }

    // 1. Verificação de cache persistente (data/fiscal-cache.json)
    const cachedByCnpj = fiscalCacheService.findValidByCnpj<CnpjFiscalInfo>(cleanCnpj);
    if (cachedByCnpj) {
      console.log(
        `[CnpjService] Cache fiscal HIT (${cachedByCnpj.key} | fonte original: ${cachedByCnpj.source} | expira: ${cachedByCnpj.expiresAt})`
      );
      return {
        ...cachedByCnpj.data,
        fromCache: true,
      };
    }

    // 2. Consulta em tempo real no CCC (quando CCC_API_TOKEN estiver configurado) ou modo gratuito
    let resolved: { payload: MappedProviderPayload; source: FiscalValidationSource };

    if (env.CCC_API_TOKEN && env.CCC_API_PROVIDER !== 'none') {
      try {
        resolved = await this.queryPaidCcc(cleanCnpj);
      } catch (cccErr: any) {
        const status = cccErr?.response?.status;
        console.warn(
          `[CnpjService] Falha na consulta CCC (${env.CCC_API_PROVIDER}${
            status ? ` HTTP ${status}` : ''
          }: ${cccErr?.message}). Acionando modo gratuito/fallback...`
        );
        resolved = await this.queryFreeApis(cleanCnpj);
      }
    } else {
      resolved = await this.queryFreeApis(cleanCnpj);
    }

    const { payload, source } = resolved;

    // 3. Verifica cache exato por `${cnpj}_${uf}` caso já exista entrada válida para esta UF
    const exactCached = fiscalCacheService.get<CnpjFiscalInfo>(cleanCnpj, payload.uf);
    if (exactCached) {
      console.log(
        `[CnpjService] Cache fiscal HIT exato (${exactCached.key} | fonte original: ${exactCached.source})`
      );
      return {
        ...exactCached.data,
        fromCache: true,
      };
    }

    // 4. Aplica regra fiscal exata: UF do estabelecimento + IE ativa + exceção Construção Civil (41/42/43)
    const evaluated = evaluateFiscalStatus({
      uf: payload.uf,
      cnaePrincipal: payload.cnaePrincipal,
      registrations: payload.normalizedRegistrations,
    });

    const result: CnpjFiscalInfo = {
      cnpj: cleanCnpj,
      uf: payload.uf,
      stateRegistrations: payload.rawRegistrations,
      isExempt: evaluated.isExempt,
      indIEDest: evaluated.indIEDest,
      stateRegistration: evaluated.stateRegistration,
      cnaePrincipal: payload.cnaePrincipal,
      cnaesSecundarios: payload.cnaesSecundarios,
      isSimples: payload.isSimples,
      isMei: payload.isMei,
      isConstructionCivil: evaluated.isConstructionCivil,
      fiscalSource: source,
      fromCache: false,
      companyDetails: {
        ...payload.companyDetails,
        stateRegistration: evaluated.stateRegistration,
      },
    };

    // 5. Persiste no cache apenas após sucesso
    fiscalCacheService.set(cleanCnpj, payload.uf, result, source);

    return result;
  }
}

export const cnpjService = new CnpjService();
