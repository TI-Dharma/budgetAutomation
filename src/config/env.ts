import dotenv from 'dotenv';

dotenv.config();

export type CccApiProvider = 'infosimples' | 'cnpja' | 'none';

export interface EnvConfig {
  PORT: number;
  PROTHEUS_API_URL: string;
  PROTHEUS_USER: string;
  PROTHEUS_PASS: string;
  PROTHEUS_TENANT: string;
  PROTHEUS_DEFAULT_BRANCH: string;
  PROTHEUS_DEFAULT_PAYMENT_TERM: string;
  PROTHEUS_DEFAULT_TES: string;
  PROTHEUS_DEFAULT_PRICE_TABLE: string;
  PROTHEUS_DEFAULT_DELIVERY_DAYS: string;
  PROTHEUS_DEFAULT_FREIGHT_TYPE: string;
  PROTHEUS_DEFAULT_SALESMAN: string;
  PROTHEUS_DEFAULT_PROCESS: string;
  PROTHEUS_DEFAULT_STAGE: string;
  BITRIX_WEBHOOK_URL: string;
  BITRIX_QUOTE_DRAFT_STATUS: string;
  BITRIX_QUOTE_PRICE_UPDATED_STATUS: string;
  BITRIX_QUOTE_ERROR_STATUS: string;
  BITRIX_QUOTE_CNPJ_FIELD: string;
  BITRIX_DEAL_CNPJ_FIELD: string;
  BITRIX_COMPANY_CNPJ_FIELD: string;
  BITRIX_QUOTE_TOTVS_ID_FIELD: string;
  BITRIX_DEAL_TOTVS_ID_FIELD: string;
  // Campos da seção "DADOS COMPLEMENTOS" no Orçamento (crm.quote)
  BITRIX_QUOTE_PROPOSAL_FIELD: string;
  BITRIX_QUOTE_VALIDITY_DATE_FIELD: string;
  BITRIX_QUOTE_VALIDITY_TEXT_FIELD: string;
  BITRIX_QUOTE_PAYMENT_TOTVS_FIELD: string;
  BITRIX_QUOTE_FREIGHT_TOTVS_FIELD: string;
  BITRIX_QUOTE_SALESMAN_TOTVS_FIELD: string;
  // Campos de entrada no Orçamento (crm.quote)
  BITRIX_QUOTE_INPUT_PAYMENT_FIELD: string;
  BITRIX_QUOTE_INPUT_BRANCH_FIELD: string;
  BITRIX_QUOTE_INPUT_OPERATION_FIELD: string;
  BITRIX_QUOTE_INPUT_DELIVERY_FIELD: string;
  BITRIX_QUOTE_INPUT_FREIGHT_FIELD: string;
  // Propriedades customizadas no Catálogo de Produtos (crm.product)
  BITRIX_PRODUCT_CODE_PROP: string;
  BITRIX_PRODUCT_NCM_PROP: string;
  BITRIX_PRODUCT_CST_PROP: string;
  BITRIX_PRODUCT_ICMS_PROP: string;
  BITRIX_PRODUCT_ST_UNIT_PROP: string;
  BITRIX_PRODUCT_UNIT_PRICE_PROP: string;
  CNPJ_API_URL: string;
  CNPJA_OPEN_API_URL: string;
  CCC_API_PROVIDER: CccApiProvider;
  CCC_API_TOKEN: string;
  FISCAL_CACHE_TTL_DAYS: number;
}

function getEnvOrThrow(key: string, defaultValue?: string): string {
  const value = process.env[key] ?? defaultValue;
  if (!value || !value.trim()) {
    throw new Error(`Variável de ambiente obrigatória não definida: ${key}`);
  }
  return value.trim();
}

function normalizeTrailingSlash(url: string): string {
  return url.endsWith('/') ? url : `${url}/`;
}

function parsePositiveNumber(raw: string | undefined, fallback: number): number {
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

function parseCccProvider(raw: string | undefined): CccApiProvider {
  const normalized = String(raw || '')
    .trim()
    .toLowerCase();
  if (normalized === 'infosimples' || normalized === 'cnpja' || normalized === 'none') {
    return normalized;
  }
  return 'cnpja';
}

export const env: EnvConfig = {
  PORT: Number(process.env.PORT) || 4009,
  PROTHEUS_API_URL: getEnvOrThrow('PROTHEUS_API_URL').replace(/\/+$/, ''),
  PROTHEUS_USER: getEnvOrThrow('PROTHEUS_USER'),
  PROTHEUS_PASS: getEnvOrThrow('PROTHEUS_PASS'),
  PROTHEUS_TENANT: getEnvOrThrow('PROTHEUS_TENANT', '01,0101'),
  PROTHEUS_DEFAULT_BRANCH: process.env.PROTHEUS_DEFAULT_BRANCH?.trim() || '0101',
  PROTHEUS_DEFAULT_PAYMENT_TERM: process.env.PROTHEUS_DEFAULT_PAYMENT_TERM?.trim() || '043',
  PROTHEUS_DEFAULT_TES: process.env.PROTHEUS_DEFAULT_TES?.trim() || '501',
  PROTHEUS_DEFAULT_PRICE_TABLE: process.env.PROTHEUS_DEFAULT_PRICE_TABLE?.trim() || '003',
  PROTHEUS_DEFAULT_DELIVERY_DAYS: process.env.PROTHEUS_DEFAULT_DELIVERY_DAYS?.trim() || '10',
  PROTHEUS_DEFAULT_FREIGHT_TYPE: process.env.PROTHEUS_DEFAULT_FREIGHT_TYPE?.trim() || 'C',
  PROTHEUS_DEFAULT_SALESMAN: process.env.PROTHEUS_DEFAULT_SALESMAN?.trim() || '000001',
  PROTHEUS_DEFAULT_PROCESS: process.env.PROTHEUS_DEFAULT_PROCESS?.trim() || '000001',
  PROTHEUS_DEFAULT_STAGE: process.env.PROTHEUS_DEFAULT_STAGE?.trim() || '000001',

  get BITRIX_WEBHOOK_URL(): string {
    return normalizeTrailingSlash(getEnvOrThrow('BITRIX_WEBHOOK_URL'));
  },
  BITRIX_QUOTE_DRAFT_STATUS: process.env.BITRIX_QUOTE_DRAFT_STATUS?.trim() || 'DRAFT',
  BITRIX_QUOTE_PRICE_UPDATED_STATUS:
    process.env.BITRIX_QUOTE_PRICE_UPDATED_STATUS?.trim() || 'UC_1KJDXH',
  BITRIX_QUOTE_ERROR_STATUS: process.env.BITRIX_QUOTE_ERROR_STATUS?.trim() || 'APOLOGY',
  BITRIX_QUOTE_CNPJ_FIELD: process.env.BITRIX_QUOTE_CNPJ_FIELD?.trim() || 'UF_CRM_5EF5FA28D794B',
  BITRIX_DEAL_CNPJ_FIELD: process.env.BITRIX_DEAL_CNPJ_FIELD?.trim() || 'UF_CRM_1574685317',
  BITRIX_COMPANY_CNPJ_FIELD: process.env.BITRIX_COMPANY_CNPJ_FIELD?.trim() || 'UF_CRM_1568309909',
  BITRIX_QUOTE_TOTVS_ID_FIELD:
    process.env.BITRIX_QUOTE_TOTVS_ID_FIELD?.trim() || 'UF_CRM_5EF5FA2A0AAA7',
  BITRIX_DEAL_TOTVS_ID_FIELD:
    process.env.BITRIX_DEAL_TOTVS_ID_FIELD?.trim() || 'UF_CRM_1574778830',

  // Seção "DADOS COMPLEMENTOS" no Orçamento (crm.quote)
  BITRIX_QUOTE_PROPOSAL_FIELD:
    process.env.BITRIX_QUOTE_PROPOSAL_FIELD?.trim() || 'UF_CRM_QUOTE_1795436458166',
  BITRIX_QUOTE_VALIDITY_DATE_FIELD:
    process.env.BITRIX_QUOTE_VALIDITY_DATE_FIELD?.trim() || 'UF_CRM_QUOTE_1795438077062',
  BITRIX_QUOTE_VALIDITY_TEXT_FIELD:
    process.env.BITRIX_QUOTE_VALIDITY_TEXT_FIELD?.trim() || 'UF_CRM_QUOTE_1795439566083',
  BITRIX_QUOTE_PAYMENT_TOTVS_FIELD:
    process.env.BITRIX_QUOTE_PAYMENT_TOTVS_FIELD?.trim() || 'UF_CRM_QUOTE_1795439446620',
  BITRIX_QUOTE_FREIGHT_TOTVS_FIELD:
    process.env.BITRIX_QUOTE_FREIGHT_TOTVS_FIELD?.trim() || 'UF_CRM_QUOTE_1795439466115',
  BITRIX_QUOTE_SALESMAN_TOTVS_FIELD:
    process.env.BITRIX_QUOTE_SALESMAN_TOTVS_FIELD?.trim() || 'UF_CRM_QUOTE_1795460651826',

  // Campos de entrada no Orçamento (crm.quote)
  BITRIX_QUOTE_INPUT_PAYMENT_FIELD:
    process.env.BITRIX_QUOTE_INPUT_PAYMENT_FIELD?.trim() || 'UF_CRM_QUOTE_1795112040725',
  BITRIX_QUOTE_INPUT_BRANCH_FIELD:
    process.env.BITRIX_QUOTE_INPUT_BRANCH_FIELD?.trim() || 'UF_CRM_QUOTE_1795112385724',
  BITRIX_QUOTE_INPUT_OPERATION_FIELD:
    process.env.BITRIX_QUOTE_INPUT_OPERATION_FIELD?.trim() || 'UF_CRM_QUOTE_1795114207301',
  BITRIX_QUOTE_INPUT_DELIVERY_FIELD:
    process.env.BITRIX_QUOTE_INPUT_DELIVERY_FIELD?.trim() || 'UF_CRM_QUOTE_1795114276164',
  BITRIX_QUOTE_INPUT_FREIGHT_FIELD:
    process.env.BITRIX_QUOTE_INPUT_FREIGHT_FIELD?.trim() || 'UF_CRM_QUOTE_1795114305661',

  // Propriedades customizadas no Produto (crm.product)
  BITRIX_PRODUCT_CODE_PROP: process.env.BITRIX_PRODUCT_CODE_PROP?.trim() || 'PROPERTY_108',
  BITRIX_PRODUCT_NCM_PROP: process.env.BITRIX_PRODUCT_NCM_PROP?.trim() || 'PROPERTY_118',
  BITRIX_PRODUCT_CST_PROP: process.env.BITRIX_PRODUCT_CST_PROP?.trim() || 'PROPERTY_120',
  BITRIX_PRODUCT_ICMS_PROP: process.env.BITRIX_PRODUCT_ICMS_PROP?.trim() || 'PROPERTY_122',
  BITRIX_PRODUCT_ST_UNIT_PROP: process.env.BITRIX_PRODUCT_ST_UNIT_PROP?.trim() || 'PROPERTY_128',
  BITRIX_PRODUCT_UNIT_PRICE_PROP: process.env.BITRIX_PRODUCT_UNIT_PRICE_PROP?.trim() || 'PROPERTY_130',

  CNPJ_API_URL: normalizeTrailingSlash(
    process.env.CNPJ_API_URL?.trim() || 'https://publica.cnpj.ws/cnpj/'
  ),
  CNPJA_OPEN_API_URL: (
    process.env.CNPJA_OPEN_API_URL?.trim() || 'https://open.cnpja.com/office'
  ).replace(/\/+$/, ''),
  CCC_API_PROVIDER: parseCccProvider(process.env.CCC_API_PROVIDER),
  CCC_API_TOKEN: process.env.CCC_API_TOKEN?.trim() || '',
  FISCAL_CACHE_TTL_DAYS: parsePositiveNumber(process.env.FISCAL_CACHE_TTL_DAYS, 15),
};
