import type { WAMessage } from 'baileys';
import { WPClient } from '../wp.client';
import type { TextMessageConfig } from './types';

// Fictional state per chat (in real app would key by remoteJid)
const chatState: Record<string, { menu: number; step: number; stepTwo: number }> = {};

export class TextMessage {
  private readonly client: WPClient;
  private readonly message: WAMessage;
  private readonly isAdmin: boolean;

  constructor({ isAdmin, message, client }: TextMessageConfig) {
    this.client = client;
    this.isAdmin = isAdmin;
    this.message = message;
  }

  static isTextMessage(message: WAMessage) {
    const innerMsg = message.message;
    return innerMsg?.conversation || innerMsg?.extendedTextMessage?.text;
  }

  private getState(from: string) {
    if (!chatState[from]) chatState[from] = { menu: 0, step: 0, stepTwo: 0 };
    return chatState[from];
  }

  private resetState(from: string) {
    chatState[from] = { menu: 0, step: 0, stepTwo: 0 };
  }

  async handle() {
    // if (!this.isAdmin) {
    //   return;
    // }
    const message = this.getMessage();
    const from = this.getFrom();
    const fromMe = this.isFromMe();
    const cleanMessage = message?.trim().toLowerCase();

    if (fromMe === true || !from || cleanMessage === '') {
      return;
    }

    const state = this.getState(from);
    const choice = message?.trim().charAt(0);
    console.log('from', from);

    if (from === '134653147136087@lid' || from === '72035241828544@lid') {
      await this.client.sendTextMessage({
        message: '☠️🚫⚠️Alerta de mensagem não autorizada!⚠️🚫☠️ \n\n Por favor, verifique se sua namorada deixou voce responder a mensagem.',
        to: from,
        quoted: this.message as WAMessage,
      });
      return;
    }

    // // Menu 1: Débitos → escolher qual pagar → forma de pagamento
    // if (state.menu === 1) {
    //   // Voltar: na lista de formas de pagamento → volta para lista de dívidas
    //   if (state.step === 1 && choice === '0') {
    //     state.step = 0;
    //     state.stepTwo = 0;
    //     const debits =
    //       `*Suas dívidas em aberto* 📄\n\n` +
    //       `1 - Conta de Luz - R$ 150,00\n` +
    //       `2 - Internet - R$ 99,90\n` +
    //       `3 - Condomínio - R$ 280,00\n\n` +
    //       `0 - *Voltar* ao menu principal\n\n` +
    //       `Digite o *número* da dívida que deseja pagar (1, 2 ou 3):`;
    //     await this.client.sendTextMessage({ message: debits, to });
    //     return;
    //   }
    //   if (state.step === 0 && (choice === '1' || choice === '2' || choice === '3')) {
    //     state.stepTwo = parseInt(choice, 10);
    //     state.step = 1;
    //     const nomes = ['Conta de Luz', 'Internet', 'Condomínio'];
    //     const valores = ['R$ 150,00', 'R$ 99,90', 'R$ 280,00'];
    //     const idx = state.stepTwo - 1;
    //     await this.client.sendTextMessage({
    //       message: `Ótimo! Você escolheu: *${nomes[idx]}* (${valores[idx]}). 💡\n\nComo deseja *pagar*?\n\n1 - *PIX* (QR Code)\n2 - *Boleto*\n3 - *Link* da plataforma\n\n0 - *Voltar* à lista de dívidas\n\nDigite 1, 2 ou 3:`,
    //       to,
    //     });
    //     return;
    //   }
    //   if (state.step === 0 && choice === '0') {
    //     this.resetState(to);
    //     const m1 = `Olá! Eu sou a assistente virtual *KIVO*, da iBiztec. Que bom falar com você! 😊\n\nComo posso ajudar hoje?\n\n`;
    //     const m2 =
    //       `1 - Ver *dívidas* e pagar\n` +
    //       `2 - Ver *pagamentos já realizados*\n` +
    //       `3 - Ver *seus dados* cadastrados\n\n` +
    //       `Digite 1, 2 ou 3 para continuar.`;
    //     await this.client.sendTextMessage({ message: m1 + m2, to });
    //     return;
    //   }
    //   if (state.step === 1 && (choice === '1' || choice === '2' || choice === '3')) {
    //     const formas = ['PIX (QR Code)', 'Boleto', 'Link da plataforma'];
    //     const idx = parseInt(choice, 10) - 1;
    //     await this.client.sendTextMessage({
    //       message: `Perfeito! Você escolheu pagar por *${formas[idx]}*. 📤\n\nEm instantes você receberá as instruções para concluir o pagamento. Obrigada pela preferência! 😊`,
    //       to,
    //     });
    //     if (formas[idx] === 'PIX (QR Code)') {
    //       await this.client.sendImage({
    //         to,
    //         image: 'downloads/images.png',
    //       });
    //     } else if (formas[idx] === 'Boleto') {
    //       await this.client.sendDocument({
    //         to,
    //         document: 'downloads/Impressão-de-Boletos-MODELO.pdf',
    //       });
    //     } else if (formas[idx] === 'Link da plataforma') {
    //       await this.client.sendTextMessage({
    //         message: `O link da plataforma foi gerado com sucesso! 📤\n\n acesse: https://app.ibiztec.com.br/pagar/8811083103481013`,
    //         to,
    //       });
    //     }
    //     this.resetState(to);
    //     return;
    //   }
    // }

    // // Menu 2: Pagamentos realizados
    // if (state.menu === 2) {
    //   if (choice === '0') {
    //     this.resetState(to);
    //     const m1 = `Olá! Eu sou a assistente virtual *KIVO*, da iBiztec. Que bom falar com você! 😊\n\nComo posso ajudar hoje?\n\n`;
    //     const m2 =
    //       `1 - Ver *dívidas* e pagar\n` +
    //       `2 - Ver *pagamentos já realizados*\n` +
    //       `3 - Ver *seus dados* cadastrados\n\n` +
    //       `Digite 1, 2 ou 3 para continuar.`;
    //     await this.client.sendTextMessage({ message: m1 + m2, to });
    //     return;
    //   }
    //   const lista =
    //     `*Pagamentos realizados* 📋\n\n` +
    //     `• 15/02 - Conta de Luz - R$ 150,00 ✅\n` +
    //     `• 10/02 - Internet - R$ 99,90 ✅\n` +
    //     `• 05/02 - Condomínio - R$ 280,00 ✅\n\n` +
    //     `0 - *Voltar* ao menu principal\n\n` +
    //     `Se precisar de mais alguma coisa, é só chamar!`;
    //   await this.client.sendTextMessage({ message: lista, to });
    //   return;
    // }

    // // Menu 3: Seus dados (fictícios)
    // if (state.menu === 3) {
    //   if (choice === '0') {
    //     this.resetState(to);
    //     const m1 = `Olá! Eu sou a assistente virtual *KIVO*, da iBiztec. Que bom falar com você! 😊\n\nComo posso ajudar hoje?\n\n`;
    //     const m2 =
    //       `1 - Ver *dívidas* e pagar\n` +
    //       `2 - Ver *pagamentos já realizados*\n` +
    //       `3 - Ver *seus dados* cadastrados\n\n` +
    //       `Digite 1, 2 ou 3 para continuar.`;
    //     await this.client.sendTextMessage({ message: m1 + m2, to });
    //     return;
    //   }
    //   const info =
    //     `*Seus dados* 👤\n\n` +
    //     `Nome: Maria Silva\n` +
    //     `CPF: 123.456.789-00\n` +
    //     `E-mail: maria.silva@email.com\n` +
    //     `Telefone: (11) 98765-4321\n` +
    //     `Endereço: Rua das Flores, 100 - São Paulo/SP\n\n` +
    //     `0 - *Voltar* ao menu principal\n\n` +
    //     `Quer alterar algo? Entre em contato com nosso suporte. Estamos à disposição! 💙`;
    //   await this.client.sendTextMessage({ message: info, to });
    //   return;
    // }

    // // Menu principal: escolha 1, 2 ou 3
    // if (state.menu === 0 && (choice === '1' || choice === '2' || choice === '3')) {
    //   state.menu = parseInt(choice, 10);
    //   if (state.menu === 1) {
    //     const debits =
    //       `*Suas dívidas em aberto* 📄\n\n` +
    //       `1 - Conta de Luz - R$ 150,00\n` +
    //       `2 - Internet - R$ 99,90\n` +
    //       `3 - Condomínio - R$ 280,00\n\n` +
    //       `0 - *Voltar* ao menu principal\n\n` +
    //       `Digite o *número* da dívida que deseja pagar (1, 2 ou 3):`;
    //     await this.client.sendTextMessage({ message: debits, to });
    //   } else if (state.menu === 2) {
    //     const lista =
    //       `*Pagamentos realizados* 📋\n\n` +
    //       `• 15/02 - Conta de Luz - R$ 150,00 ✅\n` +
    //       `• 10/02 - Internet - R$ 99,90 ✅\n` +
    //       `• 05/02 - Condomínio - R$ 280,00 ✅\n\n` +
    //       `0 - *Voltar* ao menu principal\n\n` +
    //       `Se precisar de mais alguma coisa, é só chamar!`;
    //     await this.client.sendTextMessage({ message: lista, to });
    //   } else if (state.menu === 3) {
    //     const info =
    //       `*Seus dados* 👤\n\n` +
    //       `Nome: Maria Silva\n` +
    //       `CPF: 123.456.789-00\n` +
    //       `E-mail: maria.silva@email.com\n` +
    //       `Telefone: (11) 98765-4321\n` +
    //       `Endereço: Rua das Flores, 100 - São Paulo/SP\n\n` +
    //       `0 - *Voltar* ao menu principal\n\n` +
    //       `Quer alterar algo? Entre em contato com nosso suporte. Estamos à disposição! 💙`;
    //     await this.client.sendTextMessage({ message: info, to });
    //   }
    //   return;
    // }

    // // Boas-vindas (menu 0, qualquer outra mensagem)
    // if (message && to && state.menu === 0) {
    //   const m1 = `Olá! Eu sou a assistente virtual *KIVO*, da iBiztec. Que bom falar com você! 😊\n\nComo posso ajudar hoje?\n\n`;
    //   const m2 =
    //     `1 - Ver *dívidas* e pagar\n` +
    //     `2 - Ver *pagamentos já realizados*\n` +
    //     `3 - Ver *seus dados* cadastrados\n\n` +
    //     `Digite 1, 2 ou 3 para continuar.`;
    //   await this.client.sendTextMessage({
    //     message: m1 + m2,
    //     to,
    //   });
    // }
  }

  private getFrom() {
    return (
      this.message.key?.remoteJid ||
      this.message.key?.participant ||
      this.message.key?.id ||
      this.message.key?.participantAlt ||
      null
    );
  }

  private getMessage() {
    return (
      this.message.message?.conversation ||
      this.message.message?.extendedTextMessage?.text ||
      null
    );
  }

  private isFromMe() {
    return this.message.key?.fromMe;
  }
}
