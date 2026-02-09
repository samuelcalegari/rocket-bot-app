import { App } from "@rocket.chat/apps-engine/definition/App";
import { IAppAccessors, ILogger } from "@rocket.chat/apps-engine/definition/accessors";
import { IAppInfo } from "@rocket.chat/apps-engine/definition/metadata";
import { IMessage } from "@rocket.chat/apps-engine/definition/messages/IMessage";
import { IPostMessageSent } from "@rocket.chat/apps-engine/definition/messages/IPostMessageSent";
import { IHttp, IRead, IModify, IPersistence } from "@rocket.chat/apps-engine/definition/accessors";
import { SettingType } from "@rocket.chat/apps-engine/definition/settings";
import { IConfigurationExtend, IConfigurationModify } from "@rocket.chat/apps-engine/definition/accessors";

export class AiBotUpvdApp extends App implements IPostMessageSent {

    constructor(info: IAppInfo, logger: ILogger, accessors: IAppAccessors) {
        super(info, logger, accessors);
    }

    public async extendConfiguration(configuration: IConfigurationExtend): Promise<void> {
        await configuration.settings.provideSetting({
            id: 'openweb_api_url',
            type: SettingType.STRING,
            packageValue: 'https://proteus1.univ-perp.fr',
            required: true,
            public: false,
            i18nLabel: 'OpenWeb API URL',
            i18nDescription: 'URL de base pour l\'API OpenWeb'
        });

        await configuration.settings.provideSetting({
            id: 'openweb_api_key',
            type: SettingType.STRING,
            packageValue: '',
            required: true,
            public: false,
            i18nLabel: 'OpenWeb API Key',
            i18nDescription: 'Clé d\'authentification pour l\'API OpenWeb'
        });

        await configuration.settings.provideSetting({
            id: 'openweb_model',
            type: SettingType.STRING,
            packageValue: 'mrfrizzy',
            required: true,
            public: false,
            i18nLabel: 'Modèle OpenWeb',
            i18nDescription: 'Nom du modèle à utiliser'
        });

        await configuration.settings.provideSetting({
            id: 'bot_user_id',
            type: SettingType.STRING,
            packageValue: '',
            required: true,
            public: false,
            i18nLabel: 'Bot User ID',
            i18nDescription: 'ID de l\'utilisateur du bot'
        });
    }
    async executePostMessageSent(message: IMessage, read: IRead, http: IHttp, persistence: IPersistence, modify: IModify): Promise<void> {

        const apiUrl = await read.getEnvironmentReader().getSettings().getValueById('openweb_api_url');
        const apiKey = await read.getEnvironmentReader().getSettings().getValueById('openweb_api_key');
        const model = await read.getEnvironmentReader().getSettings().getValueById('openweb_model');
        const botUserId = await read.getEnvironmentReader().getSettings().getValueById('bot_user_id');

        // Test si les paramètres sont configurés
        if (!apiUrl || !apiKey || !model || !botUserId) {
            this.getLogger().debug('Paramètres API OpenWeb ou Bot User ID non configurés, message ignoré');
            return;
        }

        // Vérifier si c'est un message direct d'un utilisateur vers le bot
        const isDirectMessageToBot =
            message.sender.id !== botUserId &&
            message.room.type === 'd' &&
            message.room.userIds?.includes(botUserId);

        if (!isDirectMessageToBot) {
            return;
        }

        this.getLogger().debug('Traitement du message pour reponse du bot');

        const bot = await read.getUserReader().getById(botUserId);

        // Afficher l'indicateur de saisie
        await modify.getNotifier().typing({
            id: message.room.id,
            username: bot.username
        });

        try {
            const responseText = await this.callOpenWebUI(message.text || "", apiUrl, apiKey, model);

            // Construire et envoyer la réponse
            const builder = modify.getCreator().startMessage()
                .setSender(bot)
                .setText(responseText)
                .setRoom(message.room);

            await modify.getCreator().finish(builder);

        } catch (error) {
            this.getLogger().debug('Erreur lors de l\'appel a Open WebUI : ' + error.message);
        }
    }

    async callOpenWebUI(message: string, apiUrl: string, apiKey: string, model: string): Promise<string> {
        const url = `${apiUrl}/api/chat/completions`; // Vérifiez si /api/v1/... est nécessaire

        try {
            const response = await this.getAccessors().http.post(url, {
                headers: {
                    'Authorization': `Bearer ${apiKey}`,
                    'Content-Type': 'application/json'
                },
                data: {
                    "model": `${model}`,
                    "messages": [{ "role": "user", "content": message }],
                    "stream": false
                },
                strictSSL: false
            });

            if (response.statusCode !== 200) {
                throw new Error("Erreur API: " + response.statusCode);
            }
            else {
                if (typeof response.content === 'string') {
                    const textFragments: string[] = [];

                    response.content.split('\n').forEach(line => {
                        if (line.startsWith('data: ') && !line.includes('[DONE]')) {
                            try {
                                const json = JSON.parse(line.substring(6));
                                const content = json.choices?.[0]?.delta?.content;
                                if (content) {
                                    textFragments.push(content);
                                }
                            } catch (e) {
                                throw new Error('Erreur callOpenWebUI: ' + e.message);
                            }
                        }
                    });

                    return  textFragments.join('');
                } else {
                    throw new Error('Erreur callOpenWebUI: Réponse API inattendue (non string)');
                }
            }
        } catch (e) {
            throw new Error('Erreur callOpenWebUI: ' + e.message);
        }
    }
}
