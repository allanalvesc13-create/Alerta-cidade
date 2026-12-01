process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://test:test@localhost:5432/test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || 'test-key';
process.env.NODE_ENV = 'test';

const request = require('supertest');

jest.mock('../src/config/prisma', () => ({
  user: {
    findUnique: jest.fn(),
  },
  $disconnect: jest.fn(),
}));

jest.mock('../src/config/supabase', () => ({
  auth: {
    getUser: jest.fn(),
  },
}));

const app = require('../src/app');
const { registerSchema, loginSchema } = require('../src/validators/authValidators');
const {
  createDenunciaSchema,
  listDenunciasQuerySchema,
  updateStatusSchema,
  respondSchema,
  idParamSchema,
} = require('../src/validators/denunciaValidators');
const { createCommentSchema } = require('../src/validators/commentValidators');
const { resetPasswordSchema } = require('../src/validators/userValidators');
const sanitizeUser = require('../src/utils/sanitizeUser');
const ApiError = require('../src/utils/ApiError');

describe('Rotas HTTP públicas', () => {
  test('GET /health responde que a API está ativa', async () => {
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
  });

  test('GET /api responde com o nome da API', async () => {
    const response = await request(app).get('/api');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ name: 'AlertaCidade API', status: 'ok' });
  });

  test('rota inexistente retorna 404 no formato da API', async () => {
    const response = await request(app).get('/rota-que-nao-existe');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: 'Rota não encontrada.' });
  });

  test('rota protegida sem Bearer retorna 401', async () => {
    const response = await request(app).get('/api/auth/me');

    expect(response.status).toBe(401);
    expect(response.body.error).toBe('Token de autenticação ausente.');
  });

  test('UUID inválido em rota pública retorna 400', async () => {
    const response = await request(app).get('/api/denuncias/nao-e-uuid');

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('Dados inválidos.');
  });

  test('JSON malformado retorna 400', async () => {
    const response = await request(app)
      .post('/api/auth/register')
      .set('Content-Type', 'application/json')
      .send('{name:Ana Lima,email:ana-invalido,password:Senha123}');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'JSON inválido.' });
  });
});

describe('Validações reais de autenticação', () => {
  test('cadastro aceita dados válidos nos limites mínimos', () => {
    const result = registerSchema.safeParse({
      body: { name: 'Ana', email: 'ana@example.com', password: '123456' },
    });

    expect(result.success).toBe(true);
  });

  test('cadastro rejeita nome com menos de 2 caracteres', () => {
    const result = registerSchema.safeParse({
      body: { name: 'A', email: 'ana@example.com', password: '123456' },
    });

    expect(result.success).toBe(false);
  });

  test('cadastro rejeita senha curta', () => {
    const result = registerSchema.safeParse({
      body: { name: 'Ana Lima', email: 'ana@example.com', password: '12345' },
    });

    expect(result.success).toBe(false);
  });

  test('login rejeita e-mail inválido', () => {
    const result = loginSchema.safeParse({
      body: { email: 'email-invalido', password: '123456' },
    });

    expect(result.success).toBe(false);
  });
});

describe('Validações reais de denúncias e comentários', () => {
  test('denúncia aceita categoria válida e coordenadas no limite', () => {
    const result = createDenunciaSchema.safeParse({
      body: {
        title: 'Buraco',
        description: 'Buraco na via',
        location: 'Rua Central',
        category: 'BURACO',
        latitude: '90',
        longitude: '-180',
      },
    });

    expect(result.success).toBe(true);
  });

  test('denúncia rejeita latitude fora do limite', () => {
    const result = createDenunciaSchema.safeParse({
      body: {
        title: 'Buraco',
        description: 'Buraco na via',
        location: 'Rua Central',
        category: 'BURACO',
        latitude: '90.1',
        longitude: '0',
      },
    });

    expect(result.success).toBe(false);
  });

  test('denúncia exige latitude e longitude juntas', () => {
    const result = createDenunciaSchema.safeParse({
      body: {
        title: 'Buraco',
        description: 'Buraco na via',
        location: 'Rua Central',
        category: 'BURACO',
        latitude: '-23',
      },
    });

    expect(result.success).toBe(false);
  });

  test('lista rejeita pageSize maior que 100', () => {
    const result = listDenunciasQuerySchema.safeParse({
      query: { pageSize: '101' },
    });

    expect(result.success).toBe(false);
  });

  test('lista aceita pageSize igual a 100 e converte a página', () => {
    const result = listDenunciasQuerySchema.safeParse({
      query: { page: '2', pageSize: '100' },
    });

    expect(result.success).toBe(true);
    expect(result.data.query).toMatchObject({ page: 2, pageSize: 100 });
  });

  test('comentário aceita 300 caracteres e rejeita 301', () => {
    const valid = createCommentSchema.safeParse({
      params: { id: '123e4567-e89b-12d3-a456-426614174000' },
      body: { text: 'a'.repeat(300) },
    });
    const invalid = createCommentSchema.safeParse({
      params: { id: '123e4567-e89b-12d3-a456-426614174000' },
      body: { text: 'a'.repeat(301) },
    });

    expect(valid.success).toBe(true);
    expect(invalid.success).toBe(false);
  });

  test('resposta oficial rejeita texto vazio', () => {
    const result = respondSchema.safeParse({
      params: { id: '123e4567-e89b-12d3-a456-426614174000' },
      body: { text: '   ' },
    });

    expect(result.success).toBe(false);
  });

  test('status aceita RESOLVIDO e rejeita status desconhecido', () => {
    const params = { id: '123e4567-e89b-12d3-a456-426614174000' };

    expect(updateStatusSchema.safeParse({ params, body: { status: 'RESOLVIDO' } }).success).toBe(true);
    expect(updateStatusSchema.safeParse({ params, body: { status: 'CONCLUIDO' } }).success).toBe(false);
  });
});

describe('Utilitários e tratamento de erros', () => {
  test('sanitizeUser não expõe campos de senha', () => {
    const sanitized = sanitizeUser({
      id: '123',
      name: 'Ana',
      role: 'cidadao',
      photo_url: null,
      password_hash: 'secret',
    }, 'ana@example.com');

    expect(sanitized).not.toHaveProperty('password_hash');
  });

  test('ApiError mantém status e mensagem configurados', () => {
    const error = ApiError.badRequest('Dados inválidos.', { campo: ['obrigatório'] });

    expect(error).toBeInstanceOf(ApiError);
    expect(error.statusCode).toBe(400);
    expect(error.message).toBe('Dados inválidos.');
    expect(error.details).toEqual({ campo: ['obrigatório'] });
  });

  test('resetPassword exige entre 6 e 72 caracteres', () => {
    const params = { id: '123e4567-e89b-12d3-a456-426614174000' };

    expect(resetPasswordSchema.safeParse({ params, body: { password: '12345' } }).success).toBe(false);
    expect(resetPasswordSchema.safeParse({ params, body: { password: '123456' } }).success).toBe(true);
    expect(resetPasswordSchema.safeParse({ params, body: { password: 'x'.repeat(73) } }).success).toBe(false);
  });

  test('idParamSchema rejeita parâmetro que não seja UUID', () => {
    expect(idParamSchema.safeParse({ params: { id: '123' } }).success).toBe(false);
  });
});
