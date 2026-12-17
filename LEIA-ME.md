# Meu Percurso • edição piloto

A plataforma atende cursos de diferentes instituições com calendário semestral e notas de zero a dez. A matriz pronta de Engenharia de Produção da UNIRIO 2018/1 permanece opcional. O aplicativo não efetua matrículas ou consultas automáticas ao sistema acadêmico.

## Seleção de disciplinas no Início

Use + Matéria para cadastrar diretamente no painel. Clique no nome da matéria para editar notas como antes. Marque a caixa à esquerda de uma disciplina e use Editar para ajustar nome, carga horária, período e registros.

- Marque várias caixas ou use Todas para selecionar as disciplinas exibidas pelo filtro. A seleção considera códigos únicos. Alterar o filtro limpa as marcações.
- Use a lixeira e confira a lista antes de confirmar a exclusão definitiva. Cancelar preserva os registros. A exclusão afeta todos os semestres dos códigos escolhidos, incluindo avaliações, horários, faltas, planos e vínculos de pré-requisito. Faça backup antes. O PDF original permanece intacto.
- Para preservar notas, use Retirar dos cálculos. Para reverter, abra Fora dos cálculos, marque as matérias e escolha Incluir nos cálculos. O CR oficial e os requisitos da matriz permanecem como referência.
- Outras da matriz reúne matérias cadastradas sem acompanhamento ou registro no histórico. Marque as pendentes e use + Semestre para acompanhar.

## Importar um histórico

Escolha Importar histórico PDF e anexe o documento. Em um perfil vazio, a leitura de um curso identificado sem registros incompletos abre o painel automaticamente. Se já houver um perfil, confira a prévia e confirme a atualização. Guarde um backup antes de migrar para outro arquivo HTML.

Início, Notas e Semestre usam o mesmo histórico. Filtre por matéria, nome, código, semestre ou situação. Limpar restaura a lista. A média do histórico é simples e exclui dispensas e registros sem nota. As avaliações lançadas pelo aluno ficam separadas. O painel não substitui o coeficiente da instituição.

No modelo IBMR, as dispensas sem período ficam em Sem data. Disciplinas pendentes do período atual sem nota ficam disponíveis para acompanhamento sem confirmar matrícula. As extras aparecem no aviso da importação. Confira optativas e equivalências na instituição. Horários e faltas precisam ser preenchidos se não constarem do histórico.

## Começar pelas notas

Abra Ver demonstração para explorar um exemplo temporário. Para começar de verdade, informe curso, primeira matéria e semestre na tela inicial. Para cadastrar uma matriz completa, escolha Criar meu painel.

Em Notas, abra uma matéria. Inclua todas as avaliações previstas, com seus pesos relativos e datas. Para 40% e 60%, use 4 e 6. Deixe a nota vazia até sair o resultado. Zero conta como nota. A simulação é temporária. Salve os lançamentos reais para atualizar o painel e a agenda.

A média parcial da disciplina usa apenas os pesos das avaliações com nota. A nota necessária é a média ponderada a obter nas avaliações em branco para atingir a meta pessoal, arredondada para cima em centésimos. O painel mostra a média simples das médias das disciplinas com nota. Regras de recuperação, arredondamento, frequência e coeficiente oficial dependem da instituição. Registre os resultados oficiais separadamente no histórico.

Ao alterar o semestre no perfil do mesmo curso, consulte os boletins anteriores em Notas. Para voltar a editar um período, selecione-o novamente no perfil. Faça backup antes de mudar de curso ou de dispositivo.

## Configurar um curso

1. Selecione Meu curso e informe o nome. Preencha a instituição e a versão da matriz para distinguir ofertas. A coordenação também pode publicar uma matriz para alunos com conta.
2. Para importar um histórico, escolha um PDF com texto selecionável. Revise os registros, a instituição, a versão e o semestre atual. A leitura suporta padrões do SIE e linhas simples como “2026/1 DIR-101 Direito Civil 60 8,5 APROVADO”. Outros formatos podem gerar registros ausentes ou incorretos. PDFs escaneados sem texto exigem cadastro manual ou tabela. Um histórico geralmente não contém todas as obrigações futuras.
3. Abra Disciplinas da matriz. Adicione as disciplinas ou importe um arquivo UTF-8 separado por ponto e vírgula ou tabulação. Use o exemplo modelo-matriz.csv na pasta principal. Substitua todas as linhas de exemplo. As colunas são código, nome, horas, período e códigos dos pré-requisitos separados por vírgula. Não inclua ponto e vírgula dentro dos campos. Cada código pode ter até 32 caracteres, com letras sem acentos, números, ponto, hífen, barra e sublinhado. O limite é de 500 disciplinas. Linhas com o mesmo código atualizam a disciplina já cadastrada.
4. O período pode ficar vazio. Informe as horas e todos os pré-requisitos antes de confirmar a matriz. As dependências são cumulativas. Cadastre apenas as optativas escolhidas para a simulação. Para requisitos adicionais, use uma linha por categoria, como Estágio;200. Salve e volte ao perfil para registrar horas cumpridas.
5. Confirme a matriz somente após revisar as disciplinas obrigatórias. A previsão representa a conclusão das disciplinas cadastradas. A confirmação não substitui a validação da faculdade. É possível começar com uma matriz parcial.
6. Cada conta mantém um percurso ativo. Baixe um backup antes de trocar de curso. Os backups sem campo de curso da edição anterior são interpretados como Engenharia de Produção da UNIRIO. Não restaure arquivos novos em versões antigas.

## Coordenação

Cadastre a matriz no perfil administrativo, confirme e salve. Abra Conta e Coordenação, depois publique a matriz. A publicação contém somente a estrutura curricular. Os alunos devem entrar na conta, atualizar a página e selecionar a matriz no perfil. Publique horários com a mesma instituição, curso e versão. O calendário é comum à instância. Planos compartilhados são visíveis a todos os administradores. Para isolamento entre instituições use instâncias e bancos distintos.

## Teste no computador

Para uso individual, abra o arquivo avulso Meu-Percurso-Selecao.html em um navegador moderno. É possível preencher o perfil ou usar um PDF com texto selecionável. O modo local salva os dados no navegador. Se o navegador bloquear armazenamento de arquivos locais, use a versão com servidor. Em celulares que não executam HTML baixado, use uma hospedagem HTTPS. O menu Mais reúne as telas adicionais.

Use Histórico para baixar o backup e transferir os dados para outro endereço ou computador. A restauração substitui o estado da conta ou do navegador ativo. O JSON contém dados pessoais. O perfil de uma conta é separado do modo local. Um backup anterior da versão 2 é aceito. Guarde uma cópia original antes de migrar.

## Servidor com contas no Windows

Extraia o ZIP. Use Python 3.11 ou 3.12. No terminal da pasta que contém server.py, execute

```powershell
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe server.py criar admin coordenacao
.\.venv\Scripts\python.exe server.py criar aluno estudante
.\.venv\Scripts\python.exe server.py
```

Cada comando criar pede uma senha própria duas vezes. Use nomes diferentes para cada conta. No Linux, use python3 para criar o ambiente e .venv/bin/python nos demais comandos. Abra http://127.0.0.1:8080/ exatamente nesse endereço. Para encerrar, use Ctrl+C. Para reiniciar, repita apenas o último comando. Use dados fictícios durante os testes.

1. Entre em Conta com o usuário de coordenação e abra Coordenação. Publique um prazo e uma turma no semestre de teste.
2. Em outro navegador, entre como aluno. Abra o perfil, confirme o semestre e salve. Em Semestre, adicione a oferta à grade. Compare os horários A e B. A lista de disciplinas selecionadas é comum às duas grades. Retirar uma oferta não apaga aulas já copiadas.
3. Registre notas, pesos e faltas. Para faltas, informe total e faltas na mesma unidade. O mínimo inicial de 75% é um exemplo configurável. O CR simulado é a média ponderada pelos pesos informados. Confirme regras acadêmicas e arredondamento com a instituição.
4. Em Simuladores, defina as horas e o máximo de disciplinas. A sugestão percorre os períodos em ordem, pula disciplinas que excedem o limite e exige todos os pré-requisitos em períodos anteriores. Aplique para substituir o plano. A previsão pressupõe aprovação e oferta regular. Ela não garante vaga, compatibilidade de horários futuros ou conclusão de todos os requisitos de carga. O limite de 420h é editável e não é uma regra da faculdade.
5. Em Planejar, revise o texto antes de enviar à coordenação. O envio é uma cópia do plano naquele momento. As notas e o PDF ficam fora desse envio. A coordenação comenta e o aluno vê o parecer em Conta. Recarregue para ver alterações de outros usuários. Cada instância atende uma única comunidade e todos os administradores veem todos os planos enviados.
6. O assistente local aceita perguntas sobre o percurso e os códigos das disciplinas. Funciona com regras. A opção de IA generativa só aparece com conta e servidor configurado. O envio requer escolha e confirmação. O assistente não altera notas ou matrículas.

## Integrações opcionais

Configure variáveis de ambiente do processo do servidor. Não inclua segredos em web, no HTML ou no repositório.

- PUBLIC_URL define a origem externa exata, sem barra final. PORT define a porta interna, padrão 8080. O servidor escuta em 127.0.0.1. Use proxy reverso com HTTPS para acesso externo. O proxy deve encaminhar a origem correta e limitar requisições. Sirva o aplicativo pela raiz, sem expor private, server.py ou a pasta do projeto.
- CAMPUS_DATA define a pasta privada persistente. O padrão é private junto ao servidor. Proteja o banco SQLite e a chave de sessão, restrinja o acesso e faça backups consistentes. O banco não tem criptografia própria. Evite múltiplas abas editando a mesma conta. Conflitos bloqueiam a gravação. Baixe o backup antes de recarregar.
- Para OpenID Connect, registre um cliente confidencial na instituição com retorno PUBLIC_URL/callback. Configure OIDC_METADATA com o endereço HTTPS de descoberta, OIDC_ID, OIDC_SECRET e OIDC_DOMAIN com o domínio de e-mail permitido, sem arroba. O provedor precisa fornecer e-mail verificado. OIDC_ADMINS aceita e-mails separados por vírgulas, sem espaços. LOCAL_LOGIN=0 desliga as senhas locais. Teste o acesso administrativo antes de desligá-las. Contas OIDC são distintas das contas por senha.
- Para a IA, configure OPENAI_API_KEY e OPENAI_MODEL com um modelo disponível para a conta que aceite a API Responses. A chamada envia pergunta e resumo local confirmado, com store desativado. Há custo conforme uso. Revise os termos de tratamento de dados e a autorização institucional antes de ativar. As chaves nunca devem ser digitadas por alunos na página.

## Antes de utilizar com alunos reais

Valide a matriz, equivalências, formato de histórico, notas, faltas e prazos com a coordenação. Não há importação automática de dados oficiais. Teste o provedor real de identidade, a infraestrutura, dispositivos físicos, restauração do banco, acessibilidade e carga concorrente. Defina políticas de acesso, retenção, exclusão e privacidade com a faculdade. Faça revisão de segurança e proteção de dados antes de colocar o piloto em produção.

O arquivo web/index.html usa os módulos da pasta web e precisa de servidor HTTP. A biblioteca PDF.js é carregada sob demanda e preserva seus avisos de licença em web/vendor. As telas usam fontes do sistema e SVGs embutidos. O código do servidor não é necessário para usar as funções pessoais.

## Referências

- https://bcc.ime.usp.br/matrusp/
- https://uwconnect.uw.edu/it?id=kb_article_view&sysparm_article=KB0033839
- https://www.unirio.br/portaldoaluno/
- https://docs.authlib.org/en/latest/client/flask.html
- https://developers.openai.com/api/docs/guides/conversation-state/
