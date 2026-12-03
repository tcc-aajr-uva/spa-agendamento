import "dotenv/config";
import { createHash, randomBytes } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  PrismaClient,
  type MotivoEncerramento,
  type Perfil,
  type Presenca,
  type StatusAgendamento,
  type TipoEvento,
  type Turno,
} from "../src/generated/prisma/client";
import { DIAS_DA_SEMANA, formatarHora, hojeNoBrasil, primeiraDataNoDia } from "../src/lib/agendamento/regras";
import { gerarHashDaSenha } from "../src/lib/auth/password";
import { idadeEm, MAIORIDADE } from "../src/lib/paciente/dados-paciente";

// Cenário de apresentação do SPA: duas unidades com equipes, salas, usuários de todos os perfis,
// pacientes em todas as situações do atendimento, lista de espera, solicitações de acesso e convites.
// As datas são relativas ao momento em que o seed roda; rode-o no dia da apresentação.

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

const UM_MINUTO_MS = 60 * 1000;
const UMA_HORA_MS = 60 * UM_MINUTO_MS;
const UM_DIA_MS = 24 * UMA_HORA_MS;
const UMA_SEMANA_MS = 7 * UM_DIA_MS;
const FUSO_EM_MINUTOS = 3 * 60;
const DURACAO_DA_SESSAO = 50;
const PRAZO_DE_CONFIRMACAO_HORAS = 48;
const DOMINIO = "spa.teste";

const agora = new Date();
const hoje = hojeNoBrasil(agora);

function data(ano: number, mes: number, dia: number): Date {
  return new Date(Date.UTC(ano, mes - 1, dia));
}

function semestre(ano: number, segundo: boolean) {
  return segundo ? { inicio: data(ano, 7, 1), fim: data(ano, 12, 31) } : { inicio: data(ano, 1, 1), fim: data(ano, 6, 30) };
}

const segundoSemestre = hoje.getUTCMonth() >= 6;
const PERIODO_ATUAL = semestre(hoje.getUTCFullYear(), segundoSemestre);
const PERIODO_ANTERIOR = segundoSemestre ? semestre(hoje.getUTCFullYear(), false) : semestre(hoje.getUTCFullYear() - 1, true);

// ---------------------------------------------------------------------------------------------
// Estrutura: unidades, salas, equipes e usuários
// ---------------------------------------------------------------------------------------------

type Pessoa = { chave: string; nome: string };
type DefPaciente = { nome: string; nascimento: string; responsavel?: string };
type DefEstagiario = Pessoa & { limite: number; liberado?: boolean; preferencias: [number, Turno][]; espera?: DefPaciente[] };
type DefEquipe = { nome: string; supervisor: Pessoa; estagiarios: DefEstagiario[] };
type DefSala = { nome: string; horaInicio: number; horaFim: number; ativa?: boolean };
type DefUnidade = { nome: string; secretaria: Pessoa; salas: DefSala[]; equipes: DefEquipe[] };

const adulto = (nome: string, nascimento: string): DefPaciente => ({ nome, nascimento });
const menor = (nome: string, nascimento: string, responsavel: string): DefPaciente => ({ nome, nascimento, responsavel });

const DIAS_DE_ATENDIMENTO = [1, 2, 3, 4, 5, 6];

const SALAS: DefSala[] = [
  { nome: "Sala 1", horaInicio: 480, horaFim: 730 },
  { nome: "Sala 2", horaInicio: 730, horaFim: 1260 },
  { nome: "Sala 3", horaInicio: 480, horaFim: 1260 },
];

const COORDENACAO: Pessoa = { chave: "helena.vasconcellos", nome: "Helena Marques Vasconcellos" };

const UNIDADES: DefUnidade[] = [
  {
    nome: "Tijuca",
    secretaria: { chave: "rosangela.lima", nome: "Rosângela Pereira Lima" },
    salas: [...SALAS, { nome: "Sala 4", horaInicio: 480, horaFim: 1260, ativa: false }],
    equipes: [
      {
        nome: "Psicoterapia de adultos",
        supervisor: { chave: "ricardo.menezes", nome: "Ricardo Albuquerque Menezes" },
        estagiarios: [
          {
            chave: "mariana.ribeiro",
            nome: "Mariana Costa Ribeiro",
            limite: 6,
            preferencias: [[1, "TARDE"], [3, "TARDE"], [5, "MANHA"]],
            espera: [adulto("Priscila Gonçalves Rocha", "1991-09-08"), adulto("Marcos Vinícius Teixeira", "2001-04-17")],
          },
          {
            chave: "lucas.barbosa",
            nome: "Lucas Henrique Barbosa",
            limite: 8,
            preferencias: [[2, "TARDE"], [4, "TARDE"]],
            espera: [
              adulto("Vanessa Lopes Figueiredo", "1989-03-22"),
              adulto("Daniel Oliveira Brito", "2000-01-14"),
              adulto("Simone Araújo Quintela", "1972-07-09"),
            ],
          },
          {
            chave: "beatriz.moreira",
            nome: "Beatriz Santana Moreira",
            limite: 8,
            preferencias: [[1, "MANHA"], [3, "MANHA"], [6, "MANHA"]],
            espera: [adulto("Cristiane Moraes Leal", "1985-10-10"), adulto("Otávio Bastos Rangel", "1999-11-30")],
          },
        ],
      },
      {
        nome: "Infantil",
        supervisor: { chave: "patricia.teixeira", nome: "Patrícia Gomes Teixeira" },
        estagiarios: [
          {
            chave: "julia.araujo",
            nome: "Júlia Fernandes Araújo",
            limite: 8,
            preferencias: [[1, "TARDE"], [3, "TARDE"], [5, "TARDE"]],
            espera: [
              menor("Davi Lucas Martins", "2017-06-30", "Rosana Martins"),
              menor("Laura Pinto Guimarães", "2020-02-14", "Eduarda Pinto Guimarães"),
              menor("Heitor Ramos Fontoura", "2015-09-09", "Luciana Ramos Fontoura"),
              menor("Valentina Souza Leite", "2018-12-22", "Viviane Souza Leite"),
            ],
          },
          {
            chave: "gabriel.monteiro",
            nome: "Gabriel Rocha Monteiro",
            limite: 8,
            preferencias: [[2, "MANHA"], [4, "MANHA"]],
            espera: [
              menor("Theo Fernandes Bezerra", "2018-04-02", "Marcela Fernandes Bezerra"),
              menor("Isadora Cavalcante Melo", "2016-08-28", "Bianca Cavalcante Melo"),
              menor("Benício Teles Saraiva", "2021-01-19", "Flávia Teles Saraiva"),
              menor("Lorena Batista Aguiar", "2015-12-03", "Roberta Batista Aguiar"),
            ],
          },
          {
            chave: "larissa.campos",
            nome: "Larissa Duarte Campos",
            limite: 8,
            preferencias: [[3, "TARDE"], [5, "TARDE"], [6, "MANHA"]],
            espera: [
              menor("Maria Clara Torres Bueno", "2019-05-21", "Ana Paula Torres Bueno"),
              menor("Pietro Galvão Assis", "2017-09-13", "Rogério Galvão Assis"),
              menor("Lara Menezes Peixoto", "2020-11-04", "Gisele Menezes Peixoto"),
              menor("Bento Siqueira Lago", "2018-02-26", "Marina Siqueira Lago"),
            ],
          },
        ],
      },
      {
        nome: "Avaliação neuropsicológica",
        supervisor: { chave: "eduardo.prado", nome: "Eduardo Siqueira Prado" },
        estagiarios: [
          {
            chave: "camila.lopes",
            nome: "Camila Rezende Lopes",
            limite: 6,
            preferencias: [[2, "TARDE"], [4, "TARDE"]],
            espera: [
              adulto("Terezinha Albuquerque Ramos", "1949-01-15"),
              menor("Yasmin Rodrigues Paiva", "2010-10-02", "Sandra Rodrigues Paiva"),
            ],
          },
          {
            chave: "thiago.correia",
            nome: "Thiago Batista Correia",
            limite: 6,
            preferencias: [[1, "MANHA"], [5, "MANHA"]],
            espera: [
              adulto("Elaine Pimentel Costa", "1970-05-18"),
              menor("Giovanna Lima Prates", "2009-08-08", "Renato Lima Prates"),
            ],
          },
        ],
      },
    ],
  },
  {
    nome: "Barra",
    secretaria: { chave: "claudia.fontes", nome: "Cláudia Nogueira Fontes" },
    salas: SALAS,
    equipes: [
      {
        nome: "Avaliação neuropsicológica",
        supervisor: { chave: "fernanda.brandao", nome: "Fernanda Azevedo Brandão" },
        estagiarios: [
          {
            chave: "rafael.pinheiro",
            nome: "Rafael Souza Pinheiro",
            limite: 6,
            preferencias: [[1, "TARDE"], [3, "TARDE"]],
            espera: [adulto("Natasha Ventura Lessa", "1988-07-30")],
          },
          {
            chave: "isabela.cardoso",
            nome: "Isabela Martins Cardoso",
            limite: 6,
            preferencias: [[2, "MANHA"], [4, "MANHA"], [6, "MANHA"]],
            espera: [adulto("Cristina Lemos Furtado", "1977-08-19"), adulto("Raul Pessanha Gomide", "1963-05-07")],
          },
          {
            chave: "vinicius.tavares",
            nome: "Vinícius Lima Tavares",
            limite: 6,
            liberado: false,
            preferencias: [[5, "TARDE"]],
          },
        ],
      },
      {
        nome: "Infantil",
        supervisor: { chave: "marcelo.viana", nome: "Marcelo Antunes Viana" },
        estagiarios: [
          {
            chave: "leticia.carvalho",
            nome: "Letícia Moura Carvalho",
            limite: 8,
            preferencias: [[1, "MANHA"], [3, "MANHA"], [5, "TARDE"]],
            espera: [
              menor("Elisa Rios Barcellos", "2020-04-27", "Renata Rios Barcellos"),
              menor("Mirela Castro Junqueira", "2016-11-14", "Sílvio Castro Junqueira"),
            ],
          },
          {
            chave: "pedro.dias",
            nome: "Pedro Henrique Alves Dias",
            limite: 8,
            preferencias: [[2, "TARDE"], [4, "TARDE"]],
            espera: [
              menor("Benjamin Rocha Valadares", "2017-07-17", "Tânia Rocha Valadares"),
              menor("Olívia Guedes Brandt", "2020-05-05", "Mariano Guedes Brandt"),
              menor("Caio Henrique Paixão", "2015-02-20", "Lucimar Paixão"),
            ],
          },
        ],
      },
    ],
  },
];

// Estagiário do semestre passado, hoje inativo: atendeu pacientes que foram encerrados ou transferidos.
const EX_ESTAGIARIO = { chave: "bruno.reis", nome: "Bruno Cavalcanti Reis", unidade: "Tijuca", equipe: "Psicoterapia de adultos" };

// Estagiários cadastrados que ainda não criaram a senha: um convite em aberto e um que venceu.
const CONVIDADOS = [
  { chave: "amanda.rocha", nome: "Amanda Ferreira Rocha", unidade: "Tijuca", equipe: "Infantil", criadoHaHoras: 2 },
  { chave: "diego.freitas", nome: "Diego Nascimento Freitas", unidade: "Barra", equipe: "Infantil", criadoHaHoras: 24 * 6 },
];
const DURACAO_DO_CONVITE_HORAS = 24;

type DefSolicitacao = {
  nome: string;
  chave: string;
  unidade: string;
  criadaHaHoras: number;
  decisao?: { haHoras: number; aprovada: true } | { haHoras: number; motivo: string };
};

const SOLICITACOES: DefSolicitacao[] = [
  { nome: "Natália Cristina Barros", chave: "natalia.barros", unidade: "Tijuca", criadaHaHoras: 20 },
  { nome: "Felipe Augusto Mendes", chave: "felipe.mendes", unidade: "Barra", criadaHaHoras: 50 },
  { nome: "Carolina Peixoto Dantas", chave: "carolina.dantas", unidade: "Tijuca", criadaHaHoras: 96 },
  { nome: "Amanda Ferreira Rocha", chave: "amanda.rocha", unidade: "Tijuca", criadaHaHoras: 30, decisao: { haHoras: 2, aprovada: true } },
  {
    nome: "João Victor Sampaio",
    chave: "joao.sampaio",
    unidade: "Barra",
    criadaHaHoras: 24 * 14,
    decisao: { haHoras: 24 * 12, motivo: "Não consta na relação de alunos matriculados no estágio supervisionado deste semestre." },
  },
];

// ---------------------------------------------------------------------------------------------
// Atendimentos
//
// sessoes: quantas sessões semanais já aconteceram, a última na semana passada (ou antes do desfecho).
// presencas: como terminam as sessões (P presente, F falta, J falta justificada); o resto é presença.
// ultimaEmAberto: a sessão da última semana ainda não foi registrada, para registrar ao vivo na apresentação.
// pendente: horas que faltam para vencer o prazo de 48 h (negativo = já venceu).
// desfecho: atendimento já liberado, com o motivo e há quantas semanas.
// periodoAnterior: atendimento do semestre passado.
// ---------------------------------------------------------------------------------------------

type DefAtendimento = {
  estagiario: string;
  dia: number;
  hora: string;
  paciente: DefPaciente;
  sessoes?: number;
  presencas?: string;
  semTermo?: boolean;
  ultimaEmAberto?: boolean;
  pendente?: number;
  periodoAnterior?: boolean;
  remarcadoDe?: { dia: number; hora: string };
  transferidoDe?: { estagiario: string; sessoes: number };
  desfecho?: { motivo: MotivoEncerramento; haSemanas?: number; observacao?: string };
};

const SEG = 1;
const TER = 2;
const QUA = 3;
const QUI = 4;
const SEX = 5;
const SAB = 6;

const ATENDIMENTOS: DefAtendimento[] = [
  // Tijuca / Psicoterapia de adultos
  { estagiario: "mariana.ribeiro", dia: SEG, hora: "14:40", paciente: adulto("Fernanda Oliveira Santos", "1988-03-14"), sessoes: 12, ultimaEmAberto: true },
  { estagiario: "mariana.ribeiro", dia: SEG, hora: "15:30", paciente: adulto("Rodrigo Almeida Carvalho", "1979-11-02"), sessoes: 8 },
  { estagiario: "mariana.ribeiro", dia: QUA, hora: "13:50", paciente: adulto("Juliana Pereira Machado", "1995-07-21"), sessoes: 5, presencas: "FJ", ultimaEmAberto: true },
  { estagiario: "mariana.ribeiro", dia: SEX, hora: "09:40", paciente: adulto("André Luiz Ferreira", "1984-01-30"), pendente: 30 },
  {
    estagiario: "mariana.ribeiro",
    dia: QUA,
    hora: "15:30",
    paciente: adulto("Aline Cristina Mendes", "1990-12-05"),
    sessoes: 10,
    desfecho: { motivo: "ALTA", haSemanas: 3, observacao: "Objetivos terapêuticos alcançados; orientada a procurar o serviço se precisar." },
  },
  {
    estagiario: "lucas.barbosa",
    dia: TER,
    hora: "18:00",
    paciente: adulto("Renata Barros Cunha", "1983-02-11"),
    sessoes: 10,
    transferidoDe: { estagiario: EX_ESTAGIARIO.chave, sessoes: 4 },
  },
  { estagiario: "lucas.barbosa", dia: QUI, hora: "18:00", paciente: adulto("Felipe Moreira Lacerda", "1998-08-25"), sessoes: 6 },
  {
    estagiario: "lucas.barbosa",
    dia: QUI,
    hora: "18:50",
    paciente: adulto("Tatiane Ribeiro Coelho", "1992-05-03"),
    sessoes: 3,
    remarcadoDe: { dia: TER, hora: "18:50" },
  },
  { estagiario: "lucas.barbosa", dia: TER, hora: "18:50", paciente: adulto("Carlos Eduardo Pacheco", "1976-10-28"), pendente: 5 },
  { estagiario: "beatriz.moreira", dia: SEG, hora: "08:50", paciente: adulto("Débora Martins Fragoso", "1981-09-16"), sessoes: 9 },
  { estagiario: "beatriz.moreira", dia: QUA, hora: "08:50", paciente: adulto("Paulo Roberto Esteves", "1968-12-01"), sessoes: 4, semTermo: true, ultimaEmAberto: true },
  { estagiario: "beatriz.moreira", dia: SAB, hora: "09:40", paciente: adulto("Luana Ferraz Domingues", "1997-02-27"), sessoes: 7 },
  { estagiario: "beatriz.moreira", dia: SAB, hora: "10:30", paciente: adulto("Henrique Fagundes Neves", "1987-06-08"), sessoes: 0 },
  {
    estagiario: "mariana.ribeiro",
    dia: SEG,
    hora: "14:40",
    paciente: adulto("Leonardo Castro Nunes", "1986-06-19"),
    sessoes: 14,
    periodoAnterior: true,
    desfecho: { motivo: "FIM_DO_PERIODO" },
  },
  {
    estagiario: EX_ESTAGIARIO.chave,
    dia: TER,
    hora: "18:00",
    paciente: adulto("Gustavo Henrique Sales", "1993-04-12"),
    sessoes: 15,
    periodoAnterior: true,
    desfecho: { motivo: "FIM_DO_PERIODO" },
  },
  {
    estagiario: "beatriz.moreira",
    dia: QUA,
    hora: "08:50",
    paciente: adulto("Michele Duarte Sarmento", "1990-08-14"),
    sessoes: 12,
    periodoAnterior: true,
    desfecho: { motivo: "FIM_DO_PERIODO" },
  },

  // Tijuca / Infantil
  { estagiario: "julia.araujo", dia: SEG, hora: "13:50", paciente: menor("Miguel Santos Rezende", "2017-04-12", "Carla Santos Rezende"), sessoes: 11 },
  { estagiario: "julia.araujo", dia: QUA, hora: "15:30", paciente: menor("Helena Costa Vieira", "2019-08-03", "Tatiana Costa Vieira"), sessoes: 6 },
  { estagiario: "julia.araujo", dia: SEX, hora: "14:40", paciente: menor("Arthur Oliveira Lemos", "2016-01-25", "Fábio Oliveira Lemos"), sessoes: 3 },
  { estagiario: "julia.araujo", dia: SEX, hora: "15:30", paciente: menor("Alice Ferreira Gouveia", "2018-10-19", "Daniela Ferreira Gouveia"), pendente: 40 },
  { estagiario: "gabriel.monteiro", dia: TER, hora: "09:40", paciente: menor("Bernardo Cruz Mesquita", "2016-05-05", "Leandro Cruz Mesquita"), sessoes: 8 },
  { estagiario: "gabriel.monteiro", dia: QUI, hora: "09:40", paciente: menor("Manuela Freitas Rocha", "2019-03-17", "Juliana Freitas Rocha"), sessoes: 5 },
  { estagiario: "gabriel.monteiro", dia: QUI, hora: "10:30", paciente: menor("Gael Andrade Lobo", "2020-07-07", "Raquel Andrade Lobo"), pendente: -3 },
  {
    estagiario: "gabriel.monteiro",
    dia: TER,
    hora: "10:30",
    paciente: menor("Sophia Nascimento Leão", "2017-11-11", "Kátia Nascimento Leão"),
    sessoes: 1,
    presencas: "F",
    desfecho: { motivo: "FALTA_PRIMEIRA_SESSAO", haSemanas: 4 },
  },
  { estagiario: "larissa.campos", dia: QUA, hora: "16:20", paciente: menor("Samuel Dias Portela", "2017-02-08", "Alessandra Dias Portela"), sessoes: 9 },
  { estagiario: "larissa.campos", dia: SAB, hora: "08:50", paciente: menor("Cecília Moura Rangel", "2018-06-15", "Fernando Moura Rangel"), sessoes: 6 },
  { estagiario: "larissa.campos", dia: SEX, hora: "16:20", paciente: menor("Lorenzo Vasques Barreto", "2016-10-30", "Priscila Vasques Barreto"), sessoes: 4 },

  // Tijuca / Avaliação neuropsicológica
  { estagiario: "camila.lopes", dia: TER, hora: "14:40", paciente: adulto("Maria das Graças Silveira", "1952-03-08"), sessoes: 7 },
  { estagiario: "camila.lopes", dia: QUI, hora: "14:40", paciente: menor("Matheus Gomes Ferraz", "2011-07-19", "Adriana Gomes Ferraz"), sessoes: 4 },
  { estagiario: "camila.lopes", dia: QUI, hora: "15:30", paciente: adulto("José Carlos Fonseca", "1958-09-27"), pendente: 20 },
  {
    estagiario: "camila.lopes",
    dia: TER,
    hora: "15:30",
    paciente: adulto("Wagner Santos Medeiros", "1974-04-04"),
    sessoes: 5,
    presencas: "FFJ",
    desfecho: { motivo: "TRES_FALTAS", haSemanas: 2 },
  },
  { estagiario: "thiago.correia", dia: SEG, hora: "10:30", paciente: adulto("Antônio Mendes Corrêa", "1955-12-12"), sessoes: 10 },
  { estagiario: "thiago.correia", dia: SEX, hora: "10:30", paciente: menor("Kauã Silva Moreira", "2012-03-29", "Jorge Luiz Moreira"), sessoes: 2 },

  // Barra / Avaliação neuropsicológica
  { estagiario: "rafael.pinheiro", dia: SEG, hora: "17:10", paciente: adulto("Lúcia Helena Barreto", "1957-06-21"), sessoes: 8 },
  { estagiario: "rafael.pinheiro", dia: QUA, hora: "17:10", paciente: menor("Enzo Carvalhal Lins", "2010-02-17", "Cíntia Carvalhal Lins"), sessoes: 5 },
  { estagiario: "rafael.pinheiro", dia: QUA, hora: "18:00", paciente: adulto("Igor Mattos Valente", "1994-09-03"), pendente: 9 },
  { estagiario: "rafael.pinheiro", dia: TER, hora: "17:10", paciente: adulto("Roberto Coutinho Amaral", "1961-11-23"), sessoes: 12, periodoAnterior: true },
  {
    estagiario: "rafael.pinheiro",
    dia: SEG,
    hora: "18:00",
    paciente: adulto("Sabrina Neves Couto", "1996-03-12"),
    desfecho: { motivo: "DESISTENCIA", haSemanas: 5, observacao: "Paciente iniciou acompanhamento pelo plano de saúde." },
  },
  { estagiario: "isabela.cardoso", dia: TER, hora: "08:50", paciente: adulto("Sérgio Antunes Bragança", "1965-04-26"), sessoes: 9 },
  { estagiario: "isabela.cardoso", dia: QUI, hora: "08:50", paciente: menor("Lívia Campos Arruda", "2012-12-09", "Mônica Campos Arruda"), sessoes: 4 },
  { estagiario: "isabela.cardoso", dia: QUI, hora: "09:40", paciente: adulto("Rafaela Cordeiro Viana", "1999-01-05"), sessoes: 1 },
  { estagiario: "isabela.cardoso", dia: SAB, hora: "09:40", paciente: adulto("Márcio Tavares Quintão", "1980-02-14"), pendente: 36 },

  // Barra / Infantil
  { estagiario: "leticia.carvalho", dia: SEG, hora: "09:40", paciente: menor("Clara Diniz Seabra", "2016-07-01", "Sílvia Diniz Seabra"), sessoes: 10 },
  { estagiario: "leticia.carvalho", dia: QUA, hora: "09:40", paciente: menor("Noah Pacheco Vilela", "2019-09-24", "Thaís Pacheco Vilela"), sessoes: 6 },
  { estagiario: "leticia.carvalho", dia: SEX, hora: "14:40", paciente: menor("Esther Mota Ribas", "2017-03-15", "Luciano Mota Ribas"), sessoes: 3 },
  {
    estagiario: "leticia.carvalho",
    dia: QUI,
    hora: "14:40",
    paciente: menor("Ravi Coelho Tenório", "2015-10-06", "Adriano Coelho Tenório"),
    sessoes: 13,
    periodoAnterior: true,
  },
  {
    estagiario: "leticia.carvalho",
    dia: SEX,
    hora: "15:30",
    paciente: menor("Joaquim Sampaio Fraga", "2018-08-20", "Vera Sampaio Fraga"),
    desfecho: { motivo: "NAO_CONFIRMADO", haSemanas: 2 },
  },
  { estagiario: "pedro.dias", dia: TER, hora: "14:40", paciente: menor("Maitê Barros Falcão", "2018-01-31", "Jéssica Barros Falcão"), sessoes: 7 },
  { estagiario: "pedro.dias", dia: QUI, hora: "15:30", paciente: menor("Lucca Ventura Sá", "2016-04-09", "Márcia Ventura Sá"), sessoes: 5 },
  { estagiario: "pedro.dias", dia: QUI, hora: "16:20", paciente: menor("Ana Luísa Pires Mota", "2019-12-12", "Carolina Pires Mota"), pendente: 44 },
];

// ---------------------------------------------------------------------------------------------
// Funções auxiliares
// ---------------------------------------------------------------------------------------------

const emailDe = (chave: string) => `${chave}@${DOMINIO}`;
const senhaDeTeste = process.env.SEED_SENHA ? gerarHashDaSenha(process.env.SEED_SENHA) : null;

function minutos(hora: string): number {
  const [horas, minutosDaHora] = hora.split(":").map(Number);
  return horas * 60 + minutosDaHora;
}

function noHorario(dia: Date, minutosDoDia: number): Date {
  return new Date(dia.getTime() + (minutosDoDia + FUSO_EM_MINUTOS) * UM_MINUTO_MS);
}

function ultimaAntesDe(diaSemana: number, limite: Date): Date {
  const dias = (limite.getUTCDay() - diaSemana + 7) % 7 || 7;
  return new Date(limite.getTime() - dias * UM_DIA_MS);
}

function diaUtilAntesDe(dia: Date, dias: number): Date {
  const anterior = new Date(dia.getTime() - dias * UM_DIA_MS);
  return anterior.getUTCDay() === 0 ? new Date(anterior.getTime() - UM_DIA_MS) : anterior;
}

function descreverHorario(diaSemana: number, horaInicio: number): string {
  return `${DIAS_DA_SEMANA[diaSemana]} ${formatarHora(horaInicio)}`;
}

function dataIso(dia: Date): string {
  return dia.toISOString().slice(0, 10);
}

function cpfDeTeste(numero: number): string {
  const base = String(numero).padStart(9, "0").slice(-9).split("").map(Number);
  const digito = (digitos: number[]) => {
    const soma = digitos.reduce((total, valor, indice) => total + valor * (digitos.length + 1 - indice), 0);
    const resto = (soma * 10) % 11;
    return resto === 10 ? 0 : resto;
  };
  const primeiro = digito(base);
  return [...base, primeiro, digito([...base, primeiro])].join("");
}

function emailDoPaciente(nome: string): string {
  const partes = nome
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(" ");
  return `${partes[0]}.${partes[partes.length - 1]}@exemplo.com`;
}

const CODIGOS_DE_PRESENCA: Record<string, Presenca> = { P: "PRESENTE", F: "FALTA", J: "FALTA_JUSTIFICADA" };

function montarPresencas(total: number, fim = ""): Presenca[] {
  if (fim.length > total) throw new Error(`Presenças "${fim}" maiores que ${total} sessões.`);
  const codigos: string[] = Array.from({ length: total }, (_, indice) => (total >= 7 && indice === 4 ? "J" : "P"));
  codigos.splice(total - fim.length, fim.length, ...fim.split(""));
  return codigos.map((codigo) => CODIGOS_DE_PRESENCA[codigo]);
}

function validarPresencas(def: DefAtendimento, presencas: Presenca[]) {
  const motivo = def.desfecho?.motivo;
  const descricao = `${def.paciente.nome}: `;
  if (presencas[0] === "FALTA" && motivo !== "FALTA_PRIMEIRA_SESSAO") throw new Error(`${descricao}falta na 1ª sessão cancela o atendimento.`);
  let seguidas = 0;
  presencas.forEach((presenca, indice) => {
    seguidas = presenca === "PRESENTE" ? 0 : seguidas + 1;
    const ultima = indice === presencas.length - 1;
    if (seguidas >= 3 && !(motivo === "TRES_FALTAS" && ultima)) throw new Error(`${descricao}3 faltas seguidas encerram o atendimento.`);
  });
}

async function usuario(pessoa: Pessoa, perfil: Perfil, opcoes: { ativo?: boolean; comSenha?: boolean } = {}) {
  const { ativo = true, comSenha = true } = opcoes;
  const email = emailDe(pessoa.chave);
  const salvo = await prisma.usuario.upsert({
    where: { email },
    create: { nome: pessoa.nome, email, emailVerificado: true, perfil, ativo },
    update: { nome: pessoa.nome, perfil, ativo, emailVerificado: true },
    select: { id: true },
  });

  const password = comSenha ? await senhaDeTeste : null;
  if (password) {
    await prisma.contaAutenticacao.upsert({
      where: { providerId_accountId: { providerId: "credential", accountId: salvo.id } },
      create: { accountId: salvo.id, providerId: "credential", userId: salvo.id, password },
      update: { password },
    });
  } else if (!comSenha) {
    await prisma.contaAutenticacao.deleteMany({ where: { userId: salvo.id } });
  }
  return salvo;
}

async function vincularUnidade(usuarioId: string, unidadeId: string) {
  await prisma.usuarioUnidade.upsert({
    where: { usuarioId_unidadeId: { usuarioId, unidadeId } },
    create: { usuarioId, unidadeId },
    update: { ativo: true },
  });
}

async function vincularEquipe(usuarioId: string, equipeId: string, unidadeId: string) {
  await prisma.usuarioEquipe.upsert({
    where: { usuarioId_equipeId: { usuarioId, equipeId } },
    create: { usuarioId, equipeId, unidadeId },
    update: { unidadeId, ativo: true },
  });
}

async function periodo(unidadeId: string, { inicio, fim }: { inicio: Date; fim: Date }) {
  return (
    (await prisma.periodoLetivo.findFirst({ where: { unidadeId, inicio, fim }, select: { id: true } })) ??
    (await prisma.periodoLetivo.create({ data: { unidadeId, inicio, fim }, select: { id: true } }))
  );
}

// ---------------------------------------------------------------------------------------------
// Limpeza: o seed restaura o cenário das unidades dele a cada execução
// ---------------------------------------------------------------------------------------------

async function limparCenarioAnterior() {
  const unidades = await prisma.unidade.findMany({
    where: { OR: UNIDADES.map((unidade) => ({ nome: { equals: unidade.nome, mode: "insensitive" as const } })) },
    select: { id: true },
  });
  const unidadeIds = unidades.map((unidade) => unidade.id);
  const emailsDasSolicitacoes = SOLICITACOES.map((solicitacao) => emailDe(solicitacao.chave));

  // Usuários do seed antigo (seed-...@spa.teste) e os criados ao aprovar as solicitações do cenário.
  const removidos = await prisma.usuario.findMany({
    where: { OR: [{ email: { startsWith: "seed-", endsWith: `@${DOMINIO}` } }, { email: { in: emailsDasSolicitacoes } }] },
    select: { id: true },
  });
  const usuarioIds = { in: removidos.map((removido) => removido.id) };

  const agendamentos = await prisma.agendamento.findMany({
    where: { OR: [{ unidadeId: { in: unidadeIds } }, { estagiarioId: usuarioIds }, { criadoPorId: usuarioIds }] },
    select: { id: true },
  });
  const agendamentoId = { in: agendamentos.map((agendamento) => agendamento.id) };
  await prisma.sessao.deleteMany({ where: { OR: [{ agendamentoId }, { registradoPorId: usuarioIds }] } });
  await prisma.eventoAgendamento.deleteMany({ where: { agendamentoId } });
  await prisma.eventoAgendamento.updateMany({ where: { usuarioId: usuarioIds }, data: { usuarioId: null } });
  await prisma.agendamento.deleteMany({ where: { id: agendamentoId } });

  const inscricoes = await prisma.listaEspera.findMany({
    where: { OR: [{ unidadeId: { in: unidadeIds } }, { estagiarioId: usuarioIds }, { designadoPorId: usuarioIds }] },
    select: { id: true },
  });
  const listaEsperaId = { in: inscricoes.map((inscricao) => inscricao.id) };
  await prisma.agendamento.updateMany({ where: { listaEsperaId }, data: { listaEsperaId: null } });
  await prisma.listaEspera.deleteMany({ where: { id: listaEsperaId } });
  await prisma.paciente.deleteMany({ where: { agendamentos: { none: {} }, listaEspera: { none: {} } } });

  await prisma.solicitacaoAcesso.deleteMany({ where: { OR: [{ email: { in: emailsDasSolicitacoes } }, { usuarioId: usuarioIds }] } });
  await prisma.solicitacaoAcesso.updateMany({ where: { decididoPorId: usuarioIds }, data: { decididoPorId: null } });
  await prisma.equipe.updateMany({ where: { supervisorId: usuarioIds }, data: { supervisorId: null } });
  await prisma.usuario.deleteMany({ where: { id: usuarioIds } });
}

// ---------------------------------------------------------------------------------------------
// Criação
// ---------------------------------------------------------------------------------------------

type SalaSalva = { id: string; nome: string; ativa: boolean; horaInicio: number; horaFim: number };
type UnidadeSalva = { id: string; nome: string; secretariaId: string; periodoAtualId: string; salas: SalaSalva[]; equipes: Map<string, string> };
type EstagiarioSalvo = { id: string; nome: string; unidade: UnidadeSalva; equipeId: string; supervisorId: string; def?: DefEstagiario };

async function criarEstrutura() {
  const coordenacao = await usuario(COORDENACAO, "COORDENACAO");
  const unidades = new Map<string, UnidadeSalva>();
  const estagiarios = new Map<string, EstagiarioSalvo>();
  const supervisores = new Map<string, string>();

  for (const def of UNIDADES) {
    const dados = { nome: def.nome, ativa: true, horaAbertura: 480, horaFechamento: 1260, duracaoBlocoMin: DURACAO_DA_SESSAO };
    const existente = await prisma.unidade.findFirst({ where: { nome: { equals: def.nome, mode: "insensitive" } }, select: { id: true } });
    const { id: unidadeId } = existente
      ? await prisma.unidade.update({ where: { id: existente.id }, data: dados, select: { id: true } })
      : await prisma.unidade.create({ data: dados, select: { id: true } });

    await periodo(unidadeId, PERIODO_ANTERIOR);
    const periodoAtual = await periodo(unidadeId, PERIODO_ATUAL);

    const salas: SalaSalva[] = [];
    for (const sala of def.salas) {
      const ativa = sala.ativa ?? true;
      const salva = await prisma.sala.upsert({
        where: { unidadeId_nome: { unidadeId, nome: sala.nome } },
        create: { unidadeId, nome: sala.nome, ativa },
        update: { ativa },
        select: { id: true },
      });
      await prisma.salaDisponibilidade.deleteMany({ where: { salaId: salva.id } });
      await prisma.salaDisponibilidade.createMany({
        data: DIAS_DE_ATENDIMENTO.map((diaSemana) => ({ salaId: salva.id, diaSemana, horaInicio: sala.horaInicio, horaFim: sala.horaFim })),
      });
      salas.push({ id: salva.id, nome: sala.nome, ativa, horaInicio: sala.horaInicio, horaFim: sala.horaFim });
    }

    await vincularUnidade(coordenacao.id, unidadeId);
    const secretaria = await usuario(def.secretaria, "SECRETARIA");
    await vincularUnidade(secretaria.id, unidadeId);

    const unidade: UnidadeSalva = { id: unidadeId, nome: def.nome, secretariaId: secretaria.id, periodoAtualId: periodoAtual.id, salas, equipes: new Map() };
    unidades.set(def.nome, unidade);

    for (const defEquipe of def.equipes) {
      const equipe = await prisma.equipe.upsert({
        where: { unidadeId_nome: { unidadeId, nome: defEquipe.nome } },
        create: { unidadeId, nome: defEquipe.nome },
        update: { ativa: true },
        select: { id: true },
      });
      unidade.equipes.set(defEquipe.nome, equipe.id);

      const supervisor = await usuario(defEquipe.supervisor, "SUPERVISOR");
      await vincularUnidade(supervisor.id, unidadeId);
      await vincularEquipe(supervisor.id, equipe.id, unidadeId);
      await prisma.equipe.update({ where: { id: equipe.id }, data: { supervisorId: supervisor.id } });
      supervisores.set(equipe.id, supervisor.id);

      for (const defEstagiario of defEquipe.estagiarios) {
        const estagiario = await usuario(defEstagiario, "ESTAGIARIO");
        await vincularUnidade(estagiario.id, unidadeId);
        await vincularEquipe(estagiario.id, equipe.id, unidadeId);
        const configuracao = { liberado: defEstagiario.liberado ?? true, limitePacientes: defEstagiario.limite };
        await prisma.configuracaoAtendimentoEstagiario.upsert({
          where: { estagiarioId_equipeId_periodoLetivoId: { estagiarioId: estagiario.id, equipeId: equipe.id, periodoLetivoId: periodoAtual.id } },
          create: { estagiarioId: estagiario.id, equipeId: equipe.id, unidadeId, periodoLetivoId: periodoAtual.id, ...configuracao },
          update: { unidadeId, ...configuracao },
        });
        await prisma.preferenciaEstagiario.deleteMany({ where: { estagiarioId: estagiario.id } });
        await prisma.preferenciaEstagiario.createMany({
          data: defEstagiario.preferencias.map(([diaSemana, turno]) => ({ estagiarioId: estagiario.id, diaSemana, turno })),
        });
        estagiarios.set(defEstagiario.chave, {
          id: estagiario.id,
          nome: defEstagiario.nome,
          unidade,
          equipeId: equipe.id,
          supervisorId: supervisor.id,
          def: defEstagiario,
        });
      }
    }
  }

  const unidadeDoEx = unidades.get(EX_ESTAGIARIO.unidade)!;
  const equipeDoEx = unidadeDoEx.equipes.get(EX_ESTAGIARIO.equipe)!;
  const ex = await usuario(EX_ESTAGIARIO, "ESTAGIARIO", { ativo: false });
  await vincularUnidade(ex.id, unidadeDoEx.id);
  await vincularEquipe(ex.id, equipeDoEx, unidadeDoEx.id);
  estagiarios.set(EX_ESTAGIARIO.chave, {
    id: ex.id,
    nome: EX_ESTAGIARIO.nome,
    unidade: unidadeDoEx,
    equipeId: equipeDoEx,
    supervisorId: supervisores.get(equipeDoEx)!,
  });

  const convidados = new Map<string, string>();
  for (const convidado of CONVIDADOS) {
    const unidade = unidades.get(convidado.unidade)!;
    const salvo = await usuario(convidado, "ESTAGIARIO", { comSenha: false });
    await vincularUnidade(salvo.id, unidade.id);
    await vincularEquipe(salvo.id, unidade.equipes.get(convidado.equipe)!, unidade.id);
    await prisma.convite.deleteMany({ where: { usuarioId: salvo.id } });
    const criadoEm = new Date(agora.getTime() - convidado.criadoHaHoras * UMA_HORA_MS);
    await prisma.convite.create({
      data: {
        usuarioId: salvo.id,
        tokenHash: createHash("sha256").update(randomBytes(32).toString("base64url")).digest("hex"),
        criadoEm,
        expiraEm: new Date(criadoEm.getTime() + DURACAO_DO_CONVITE_HORAS * UMA_HORA_MS),
      },
    });
    convidados.set(convidado.chave, salvo.id);
  }

  for (const solicitacao of SOLICITACOES) {
    const email = emailDe(solicitacao.chave);
    const decisao = solicitacao.decisao;
    const aprovada = decisao !== undefined && "aprovada" in decisao;
    await prisma.solicitacaoAcesso.create({
      data: {
        nome: solicitacao.nome,
        email,
        emailPendente: decisao ? null : email,
        unidadeId: unidades.get(solicitacao.unidade)!.id,
        criadoEm: new Date(agora.getTime() - solicitacao.criadaHaHoras * UMA_HORA_MS),
        status: decisao ? (aprovada ? "APROVADA" : "RECUSADA") : "PENDENTE",
        motivoRecusa: decisao && "motivo" in decisao ? decisao.motivo : null,
        usuarioId: aprovada ? convidados.get(solicitacao.chave) : null,
        decididoPorId: decisao ? coordenacao.id : null,
        decididoEm: decisao ? new Date(agora.getTime() - decisao.haHoras * UMA_HORA_MS) : null,
      },
    });
  }

  return { unidades, estagiarios };
}

type Estrutura = Awaited<ReturnType<typeof criarEstrutura>>;

async function criarPacientes() {
  const definicoes = [
    ...ATENDIMENTOS.map((atendimento) => atendimento.paciente),
    ...UNIDADES.flatMap((unidade) => unidade.equipes.flatMap((equipe) => equipe.estagiarios.flatMap((estagiario) => estagiario.espera ?? []))),
  ];
  const ids = new Map<DefPaciente, string>();
  for (const [indice, def] of definicoes.entries()) {
    const nascimento = new Date(`${def.nascimento}T00:00:00Z`);
    if (idadeEm(nascimento, agora) < MAIORIDADE && !def.responsavel) throw new Error(`${def.nome} é menor de idade e precisa de responsável.`);
    const cpf = cpfDeTeste(410000000 + indice * 7919);
    const dados = {
      nome: def.nome,
      dataNascimento: nascimento,
      telefone: `219${String(81000000 + ((indice * 7368787) % 18999999)).padStart(8, "0")}`,
      email: emailDoPaciente(def.responsavel ?? def.nome),
      responsavelNome: def.responsavel ?? null,
      responsavelCpf: def.responsavel ? cpfDeTeste(520000000 + indice * 7919) : null,
    };
    const salvo = await prisma.paciente.upsert({ where: { cpf }, create: { cpf, ...dados }, update: dados, select: { id: true } });
    ids.set(def, salvo.id);
  }
  return ids;
}

type Evento = { tipo: TipoEvento; usuarioId: string | null; observacao?: string; criadoEm: Date };

async function criarAtendimento(
  def: DefAtendimento,
  indice: number,
  { estagiarios }: Estrutura,
  pacientes: Map<DefPaciente, string>,
  ocupados: Set<string>,
) {
  const estagiario = estagiarios.get(def.estagiario);
  if (!estagiario) throw new Error(`Estagiário não encontrado: ${def.estagiario}`);
  const anterior = def.transferidoDe ? estagiarios.get(def.transferidoDe.estagiario) : undefined;
  const criador = anterior ?? estagiario;
  const { unidade, equipeId, supervisorId } = estagiario;
  const pacienteId = pacientes.get(def.paciente)!;
  const hora = minutos(def.hora);
  const periodoDoAtendimento = def.periodoAnterior ? PERIODO_ANTERIOR : PERIODO_ATUAL;
  const motivo = def.desfecho?.motivo ?? null;
  const ativo = motivo === null;
  const semConfirmacao = def.pendente !== undefined || motivo === "NAO_CONFIRMADO" || motivo === "DESISTENCIA";
  const haSemanas = def.desfecho?.haSemanas ?? 0;

  let criadoEm: Date;
  let dataInicio: Date;
  let datas: Date[] = [];
  if (semConfirmacao) {
    criadoEm =
      def.pendente !== undefined
        ? new Date(agora.getTime() - (PRAZO_DE_CONFIRMACAO_HORAS - def.pendente) * UMA_HORA_MS)
        : noHorario(new Date(hoje.getTime() - haSemanas * UMA_SEMANA_MS), 14 * 60);
    dataInicio = primeiraDataNoDia(def.dia, hojeNoBrasil(criadoEm));
  } else {
    const limite = def.periodoAnterior ? new Date(periodoDoAtendimento.fim.getTime() + UM_DIA_MS) : new Date(hoje.getTime() - haSemanas * UMA_SEMANA_MS);
    const ultimaAntesDoLimite = ultimaAntesDe(def.dia, limite);
    const ultima = def.ultimaEmAberto ? new Date(ultimaAntesDoLimite.getTime() - UMA_SEMANA_MS) : ultimaAntesDoLimite;
    const total = def.sessoes ?? 0;
    datas = Array.from({ length: total }, (_, posicao) => new Date(ultima.getTime() - (total - 1 - posicao) * UMA_SEMANA_MS)).filter(
      (dia) => dia >= periodoDoAtendimento.inicio,
    );
    dataInicio = datas[0] ?? primeiraDataNoDia(def.dia, hoje);
    const diasAntes = noHorario(diaUtilAntesDe(dataInicio, 4), 14 * 60);
    criadoEm = new Date(Math.min(diasAntes.getTime(), agora.getTime() - 2 * UM_DIA_MS));
  }
  const prazoConfirmacao = new Date(criadoEm.getTime() + PRAZO_DE_CONFIRMACAO_HORAS * UMA_HORA_MS);
  const confirmadoEm = semConfirmacao ? null : new Date(criadoEm.getTime() + 20 * UMA_HORA_MS);

  const presencas = montarPresencas(datas.length, def.presencas);
  validarPresencas(def, presencas);
  const sessoes = datas.map((dia, posicao) => ({
    data: dia,
    presenca: presencas[posicao],
    registradoPorId: (anterior && posicao < def.transferidoDe!.sessoes ? anterior : estagiario).id,
    criadoEm: noHorario(dia, hora + DURACAO_DA_SESSAO + 10),
  }));
  const primeiraPresenca = sessoes.find((sessao) => sessao.presenca === "PRESENTE");
  const termoAssinadoEm = !def.semTermo && primeiraPresenca ? primeiraPresenca.criadoEm : null;

  const sala = unidade.salas.find(
    (candidata) =>
      candidata.ativa &&
      candidata.horaInicio <= hora &&
      hora + DURACAO_DA_SESSAO <= candidata.horaFim &&
      !(ativo && ocupados.has(`${candidata.id}:${def.dia}:${hora}`)),
  );
  if (!sala) throw new Error(`Sem sala livre na ${unidade.nome}, ${descreverHorario(def.dia, hora)}.`);
  const chaveDoEstagiario = `${estagiario.id}:${def.dia}:${hora}`;
  const chaveDaSala = `${sala.id}:${def.dia}:${hora}`;
  if (ativo) {
    if (ocupados.has(chaveDoEstagiario)) throw new Error(`${estagiario.nome} já atende ${descreverHorario(def.dia, hora)}.`);
    ocupados.add(chaveDoEstagiario).add(chaveDaSala);
  }

  const eventos: Evento[] = [{ tipo: "CRIADO", usuarioId: criador.id, criadoEm }];
  if (def.remarcadoDe) {
    eventos.push({
      tipo: "REMARCADO",
      usuarioId: criador.id,
      observacao: `${descreverHorario(def.remarcadoDe.dia, minutos(def.remarcadoDe.hora))} → ${descreverHorario(def.dia, hora)} (${sala.nome}), todas as semanas`,
      criadoEm: new Date(criadoEm.getTime() + 3 * UMA_HORA_MS),
    });
  }
  if (confirmadoEm) eventos.push({ tipo: "CONFIRMADO", usuarioId: criador.id, criadoEm: confirmadoEm });
  for (const sessao of sessoes) {
    if (termoAssinadoEm && sessao === primeiraPresenca) {
      eventos.push({ tipo: "TERMO_ASSINADO", usuarioId: sessao.registradoPorId, criadoEm: sessao.criadoEm });
    }
    if (sessao.presenca !== "PRESENTE") {
      const justificada = sessao.presenca === "FALTA_JUSTIFICADA" ? " (justificada)" : "";
      eventos.push({ tipo: "FALTA", usuarioId: sessao.registradoPorId, observacao: `${dataIso(sessao.data)}${justificada}`, criadoEm: sessao.criadoEm });
    }
  }
  if (anterior && def.transferidoDe) {
    const primeiraDoNovo = sessoes[def.transferidoDe.sessoes];
    if (!primeiraDoNovo) throw new Error(`${def.paciente.nome}: a transferência precisa de sessões depois dela.`);
    eventos.push({
      tipo: "TRANSFERIDO",
      usuarioId: unidade.secretariaId,
      observacao: `De ${anterior.nome} para ${estagiario.nome}, ${DIAS_DA_SEMANA[def.dia]} às ${formatarHora(hora)}`,
      criadoEm: noHorario(diaUtilAntesDe(primeiraDoNovo.data, 2), 11 * 60),
    });
  }

  let status: StatusAgendamento = def.pendente !== undefined ? "PENDENTE" : "CONFIRMADO";
  let encerradoEm: Date | null = null;
  if (motivo) {
    const ultimaSessao = sessoes.at(-1)?.criadoEm;
    const encerramentos: Partial<Record<MotivoEncerramento, { status: StatusAgendamento; em?: Date; usuarioId: string | null }>> = {
      ALTA: { status: "ENCERRADO", em: ultimaSessao, usuarioId: estagiario.id },
      TRES_FALTAS: { status: "ENCERRADO", em: ultimaSessao, usuarioId: estagiario.id },
      FALTA_PRIMEIRA_SESSAO: { status: "CANCELADO", em: ultimaSessao, usuarioId: estagiario.id },
      NAO_CONFIRMADO: { status: "CANCELADO", em: new Date(prazoConfirmacao.getTime() + 6 * UMA_HORA_MS), usuarioId: null },
      DESISTENCIA: { status: "CANCELADO", em: new Date(criadoEm.getTime() + 22 * UMA_HORA_MS), usuarioId: estagiario.id },
      FIM_DO_PERIODO: {
        status: "ENCERRADO",
        em: noHorario(new Date(periodoDoAtendimento.fim.getTime() + 3 * UM_DIA_MS), 10 * 60),
        usuarioId: unidade.secretariaId,
      },
    };
    const encerramento = encerramentos[motivo];
    if (!encerramento?.em) throw new Error(`${def.paciente.nome}: desfecho ${motivo} sem dados suficientes.`);
    status = encerramento.status;
    encerradoEm = encerramento.em;
    eventos.push({
      tipo: status === "CANCELADO" ? "CANCELADO" : "ENCERRADO",
      usuarioId: encerramento.usuarioId,
      observacao: def.desfecho?.observacao ? `${motivo}: ${def.desfecho.observacao}` : motivo,
      criadoEm: encerradoEm,
    });
  }

  const voltouParaLista = motivo === "NAO_CONFIRMADO";
  const inscricao = await prisma.listaEspera.create({
    data: {
      unidadeId: unidade.id,
      equipeId,
      estagiarioId: criador.id,
      designadoPorId: supervisorId,
      pacienteId,
      status: voltouParaLista ? "AGUARDANDO" : "CHAMADO",
      pacienteAtivoId: voltouParaLista ? pacienteId : null,
      inscritoEm: new Date(criadoEm.getTime() - (6 + ((indice * 13) % 40)) * UM_DIA_MS),
    },
    select: { id: true },
  });

  await prisma.agendamento.create({
    data: {
      unidadeId: unidade.id,
      equipeId,
      estagiarioId: estagiario.id,
      salaId: sala.id,
      pacienteId,
      listaEsperaId: inscricao.id,
      diaSemana: def.dia,
      horaInicio: hora,
      status,
      dataInicio,
      dataFim: periodoDoAtendimento.fim,
      prazoConfirmacao,
      confirmadoEm,
      termoAssinadoEm,
      motivoEncerramento: motivo,
      encerradoEm,
      criadoPorId: criador.id,
      criadoEm,
      estagiarioAtivoChave: ativo ? chaveDoEstagiario : null,
      salaAtivaChave: ativo ? chaveDaSala : null,
      pacienteAtivoId: ativo ? pacienteId : null,
      eventos: { create: eventos.sort((a, b) => a.criadoEm.getTime() - b.criadoEm.getTime()) },
      sessoes: { create: sessoes },
    },
  });
}

async function criarListaDeEspera({ estagiarios }: Estrutura, pacientes: Map<DefPaciente, string>) {
  let indice = 0;
  for (const estagiario of estagiarios.values()) {
    for (const paciente of estagiario.def?.espera ?? []) {
      const pacienteId = pacientes.get(paciente)!;
      const diasAtras = 3 + ((indice++ * 17) % 58);
      await prisma.listaEspera.create({
        data: {
          unidadeId: estagiario.unidade.id,
          equipeId: estagiario.equipeId,
          estagiarioId: estagiario.id,
          designadoPorId: estagiario.supervisorId,
          pacienteId,
          pacienteAtivoId: pacienteId,
          inscritoEm: noHorario(new Date(hoje.getTime() - diasAtras * UM_DIA_MS), 10 * 60 + diasAtras),
        },
      });
    }
  }
}

async function conferirCarga({ estagiarios }: Estrutura) {
  for (const estagiario of estagiarios.values()) {
    if (!estagiario.def) continue;
    const [agendados, aguardando] = await Promise.all([
      prisma.agendamento.count({ where: { estagiarioId: estagiario.id, estagiarioAtivoChave: { not: null } } }),
      prisma.listaEspera.count({ where: { estagiarioId: estagiario.id, status: "AGUARDANDO" } }),
    ]);
    if (agendados + aguardando > estagiario.def.limite) {
      throw new Error(`${estagiario.nome} passou do limite: ${agendados + aguardando} de ${estagiario.def.limite} pacientes.`);
    }
  }
}

function mostrarLogins() {
  const linhas = [
    { perfil: "Coordenação", nome: COORDENACAO.nome, email: emailDe(COORDENACAO.chave) },
    ...UNIDADES.flatMap((unidade) => [
      { perfil: `Secretaria ${unidade.nome}`, nome: unidade.secretaria.nome, email: emailDe(unidade.secretaria.chave) },
      ...unidade.equipes.flatMap((equipe) => [
        { perfil: `Supervisor ${unidade.nome} / ${equipe.nome}`, nome: equipe.supervisor.nome, email: emailDe(equipe.supervisor.chave) },
        ...equipe.estagiarios.map((estagiario) => ({
          perfil: `Estagiário ${unidade.nome} / ${equipe.nome}`,
          nome: estagiario.nome,
          email: emailDe(estagiario.chave),
        })),
      ]),
    ]),
  ];
  console.log("\nCenário de apresentação criado.");
  console.log(process.env.SEED_SENHA ? "Todos entram com a senha definida em SEED_SENHA:" : "SEED_SENHA não definida: os usuários foram criados sem senha.");
  console.table(linhas);
}

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("O seed não pode rodar em produção.");

  await limparCenarioAnterior();
  const estrutura = await criarEstrutura();
  const pacientes = await criarPacientes();

  const ocupados = new Set<string>();
  for (const [indice, atendimento] of ATENDIMENTOS.entries()) {
    await criarAtendimento(atendimento, indice, estrutura, pacientes, ocupados);
  }
  await criarListaDeEspera(estrutura, pacientes);
  await conferirCarga(estrutura);
  mostrarLogins();
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (erro) => {
    console.error(erro);
    await prisma.$disconnect();
    process.exit(1);
  });
