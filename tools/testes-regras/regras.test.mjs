// Testes das regras do Firestore (firestore.rules) no emulador.
// Rodar: cd tools/testes-regras && npm install && npm test   (precisa de Java)
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { readFileSync } from "fs";
import { doc, getDoc, setDoc, deleteDoc, collection, getDocs, collectionGroup, updateDoc, serverTimestamp, deleteField } from "firebase/firestore";
const env = await initializeTestEnvironment({ projectId: "demo-t", firestore: { rules: readFileSync("../../firestore.rules","utf8"), host:"127.0.0.1", port:8085 } });
await env.withSecurityRulesDisabled(async (c) => {
  const db = c.firestore();
  await setDoc(doc(db,"turmas/t1"), { nome:"T1" });
  await setDoc(doc(db,"turmas/t1/privado/acesso"), { senha:"abc", representanteTelefone:"119" });
  await setDoc(doc(db,"turmas/t1/alunos/a1"), { nome:"Ana", excluido:false });
});
const anon = env.authenticatedContext("u1").firestore();
const admin = env.authenticatedContext("adm",{email:"rafaelnf93@gmail.com"}).firestore();
let falhas = 0;
const r = async (n,p) => { try { await p; console.log("OK  ",n);} catch(e){ falhas++; console.log("FAIL",n);} };
await r("anon le time (deve OK)", assertSucceeds(getDoc(doc(anon,"turmas/t1"))));
await r("anon le alunos (deve OK)", assertSucceeds(getDocs(collection(anon,"turmas/t1/alunos"))));
await r("anon NAO le privado", assertFails(getDoc(doc(anon,"turmas/t1/privado/acesso"))));
await r("anon NAO lista privado (group)", assertFails(getDocs(collectionGroup(anon,"privado"))));
await r("anon senha errada recusada", assertFails(setDoc(doc(anon,"turmas/t1/sessoes/u1"),{senha:"x", em: serverTimestamp()})));
await r("anon senha certa aceita", assertSucceeds(setDoc(doc(anon,"turmas/t1/sessoes/u1"),{senha:"abc", em: serverTimestamp()})));
await r("anon NAO grava sessao de outro uid", assertFails(setDoc(doc(anon,"turmas/t1/sessoes/u2"),{senha:"abc"})));
await r("anon NAO le sessao", assertFails(getDoc(doc(anon,"turmas/t1/sessoes/u1"))));
await r("sessao em time sem privado recusada", assertFails(setDoc(doc(anon,"turmas/t9/sessoes/u1"),{senha:"abc"})));
await r("admin le privado (group)", assertSucceeds(getDocs(collectionGroup(admin,"privado"))));
await r("admin grava privado", assertSucceeds(setDoc(doc(admin,"turmas/t2/privado/acesso"),{senha:"z"},{merge:true})));
await r("admin apaga campos do time", assertSucceeds(updateDoc(doc(admin,"turmas/t1"),{senha:deleteField()})));
await env.withSecurityRulesDisabled(async (c) => {
  const db = c.firestore();
  await setDoc(doc(db,"membros/adm2"), { email:"a@x.com", papel:"admin" });
  await setDoc(doc(db,"membros/prod"), { email:"p@x.com", papel:"producao" });
  await setDoc(doc(db,"convites/novo@x.com"), { papel:"producao" });
  await setDoc(doc(db,"producao/l1"), { n:1 });
  await setDoc(doc(db,"movimentacoes/m1"), { v:1 });
});
const ctx = (uid, tok) => env.authenticatedContext(uid, tok).firestore();
const master = ctx("m",{email:"rafaelnf93@gmail.com"});
const adm2 = ctx("adm2",{email:"a@x.com", email_verified:true});
const prod = ctx("prod",{email:"p@x.com", email_verified:true});
const novoNV = ctx("novo",{email:"novo@x.com", email_verified:false});
const novo = ctx("novo",{email:"novo@x.com", email_verified:true});
const intruso = ctx("i",{email:"i@x.com", email_verified:true});

await r("master convida", assertSucceeds(setDoc(doc(master,"convites/z@x.com"),{papel:"admin"})));
await r("admin NAO convida", assertFails(setDoc(doc(adm2,"convites/y@x.com"),{papel:"admin"})));
await r("admin le movimentacoes", assertSucceeds(getDoc(doc(adm2,"movimentacoes/m1"))));
await r("producao NAO le movimentacoes", assertFails(getDoc(doc(prod,"movimentacoes/m1"))));
await r("producao le producao", assertSucceeds(getDoc(doc(prod,"producao/l1"))));
await r("intruso NAO le producao", assertFails(getDoc(doc(intruso,"producao/l1"))));
await r("intruso NAO cria membro sem convite", assertFails(setDoc(doc(intruso,"membros/i"),{email:"i@x.com",papel:"admin"})));
await r("convidado sem email confirmado recusado", assertFails(setDoc(doc(novoNV,"membros/novo"),{email:"novo@x.com",papel:"producao"})));
await r("convidado NAO sobe de papel", assertFails(setDoc(doc(novo,"membros/novo"),{email:"novo@x.com",papel:"dono"})));
await r("convidado aceita com papel do convite", assertSucceeds(setDoc(doc(novo,"membros/novo"),{email:"novo@x.com",papel:"producao"})));
await r("convidado apaga o proprio convite", assertSucceeds(deleteDoc(doc(novo,"convites/novo@x.com"))));
await r("producao NAO muda o proprio papel", assertFails(updateDoc(doc(prod,"membros/prod"),{papel:"dono"})));
await r("master muda papel", assertSucceeds(updateDoc(doc(master,"membros/prod"),{papel:"admin"})));
await r("admin le privado de time", assertSucceeds(getDoc(doc(adm2,"turmas/t1/privado/acesso"))));
await r("membro le o proprio", assertSucceeds(getDoc(doc(prod,"membros/prod"))));
await r("intruso NAO lista membros", assertFails(getDocs(collection(intruso,"membros"))));
await env.cleanup();
if (falhas) { console.error(falhas + " teste(s) falharam"); process.exit(1); }
