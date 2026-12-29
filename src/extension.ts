import * as vscode from 'vscode';
import { chmodSync, unlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as net from 'net';

const DEBUG = false;
const MYLOG_FILE_NAME = process.platform === 'win32'
	? 'H:\\1.txt'
	: join(tmpdir(), 'vscode-indent-nav.log');

const BRIDGE_PREFIX = 'VSCodeIndentNavBridge';
let bridgeServer: net.Server | undefined;
let bridgeSocketPath: string | undefined;

function getBridgeSocketPath(pid: number): string {
	if (process.platform === 'win32') {
		return `\\\\.\\pipe\\${BRIDGE_PREFIX}${pid}`;
	}
	const dir = process.env.XDG_RUNTIME_DIR || tmpdir();
	return join(dir, `${BRIDGE_PREFIX}${pid}`);
}

function cleanupBridgeSocket() {
	if (process.platform !== 'win32' && bridgeSocketPath) {
		try {
			unlinkSync(bridgeSocketPath);
		} catch {
			// Ignore ENOENT or already-removed socket.
		}
	}
}

function initLogFile() {
	if (DEBUG) {
		writeFileSync(MYLOG_FILE_NAME, '', {
			flag: 'w',
		});
	}
}

function mylog(data: string) {
	if (DEBUG) {
		writeFileSync(MYLOG_FILE_NAME, data + '\n', {
			flag: 'a',
		});
	}
}

const LINE_BREAKS_REGEX = /\r?\n|\r/g;

function getActiveTextEditor(): vscode.TextEditor {
	if (vscode.window.activeTextEditor) {
		return vscode.window.activeTextEditor;
	}
	throw new Error('No active text editor');
}

function getStoryLength(json: any): any {
	const editor = getActiveTextEditor();
	const text = editor.document.getText();
	const length = text.length;
	return {
		'result': length
	};
}

function getStoryText(json: any): any {
	const editor = getActiveTextEditor();
	const text = editor.document.getText();
	return {
		'result': text
	};
}

function getLineOffsets(): Array<number> {
	const editor = getActiveTextEditor();
	const text = editor.document.getText();
	const lineBreaks = text.matchAll(LINE_BREAKS_REGEX);
	const lineStartIndices = [0];
	for (const lineBreak of lineBreaks) {
		lineStartIndices .push(
			lineBreak .index as number
			+ lineBreak[0].length
		);
	}
	return lineStartIndices ;
}

function offsetToPosition(offset: number): vscode.Position {
	const lineOffsets = getLineOffsets();
	let i: number;
	for(i = 1; i < lineOffsets.length; i++) {
		if (lineOffsets[i] > offset) {
			break;
		}
	}
	const lineIndex = i - 1;
	const characterPosition = offset - lineOffsets[lineIndex ];
	const position = new vscode.Position(lineIndex, characterPosition);
	return position;
}

function setCaretOffset(json: any): any {
	const editor = getActiveTextEditor();
	const offset = json['offset'];
	const position = offsetToPosition(offset);
	const newSelection = new vscode.Selection(position, position);
	editor.selection = newSelection;
	return {
		'result': true,
	};
}

function getCaretOffset(json: any): any {
	const editor = getActiveTextEditor();
	const cursorPosition = editor.selection.active;
	const range = new vscode.Range(0, 0, cursorPosition.line, cursorPosition.character);
	const textUntilCursor = editor.document.getText(range);
	const length = textUntilCursor.length;
	return {
		'result': length
	};
}

function setSelectionOffsets(json: any): any {
	const editor = getActiveTextEditor();
	const anchorOffset = json['anchorOffset'];
	const offset = json['offset'];
	const anchorPosition = offsetToPosition(anchorOffset);
	const position = offsetToPosition(offset);
	const newSelection = new vscode.Selection(anchorPosition, position);
	editor.selection = newSelection;
	return {
		'result': true,
	};
}

function getSelectionOffsets(json: any): any {
	const editor = getActiveTextEditor();
	const cursorPosition = editor.selection.active;
	const range = new vscode.Range(0, 0, cursorPosition.line, cursorPosition.character);
	const textUntilCursor = editor.document.getText(range);
	const length = textUntilCursor.length;
	const anchorPosition = editor.selection.anchor;
	const anchorRange = new vscode.Range(0, 0, anchorPosition.line, anchorPosition.character);
	const textUntilAnchor = editor.document.getText(anchorRange);
	const anchorLength = textUntilAnchor.length;
	return {
		'result': [
			anchorLength,
			length,
		],
	};
}

function getExtensionVersion(): string {
	const extension = vscode.extensions.getExtension('TonyMalykh.nvda-indent-nav-accessibility');
	if (extension === undefined) {
		return "0";
	}
	return extension.packageJSON.version;
}

function getStatus(json: any): any {
	return {
		'result': {
			'focused': vscode.window.state.focused,
			'activeTextEditorPresent': vscode.window.activeTextEditor !== undefined,
			'title': process.title,
			'extensionVersion': getExtensionVersion(),
			'vscodeVersion': vscode.version,
		}
	};
}

function handleRequest(json: any): any {
	let command;
	try {
		command = json['command'];
	} catch (error) {
		mylog('Error parsing JSON:' + error);
		throw new Error('No command field in json request');
	}
	let result;
	switch(command) {
		case "getStoryLength":
			result = getStoryLength(json);
			return result;
		case 'getStoryText':
			result = getStoryText(json);
			return result;
		case 'getCaretOffset':
			result = getCaretOffset(json);
			return result;
		case 'setCaretOffset':
			return setCaretOffset(json);
		case 'getSelectionOffsets':
			return getSelectionOffsets(json);
		case 'setSelectionOffsets':
			return setSelectionOffsets(json);
		case 'getStatus':
			return getStatus(json);
		default:
			throw new Error(`Unknown command: ${String(command)}`);
	}
}

function packJsonResponse(json: any): Buffer {
	const jsonString = JSON.stringify(json);
	const { Buffer } = require('buffer');
	const lengthInBytes = Buffer.byteLength(jsonString, 'utf-8');
	mylog(`packJsonResponse need ${lengthInBytes} for '${jsonString}'`);
	const buffer = Buffer.alloc(4 + lengthInBytes);
	buffer.writeUInt32LE(lengthInBytes, 0); 
	buffer.write(jsonString, 4, 'utf-8');
	return buffer;
}

export function activate(context: vscode.ExtensionContext) {
	initLogFile();
	mylog("Initializing!");

	// Create a named pipe (Windows) or Unix domain socket (Linux/POSIX) server
	const server = net.createServer((socket) => {
		let buffer = Buffer.alloc(0);
		let expectedLength = -1;
		socket.on('data', (data) => {
			mylog('Received data: ' + data.toString());
			buffer = Buffer.concat([buffer, data]);
			while (true) {
				if (expectedLength === -1) {
					if (buffer.length < 4) {
						return;
					}
					expectedLength = buffer.readUInt32LE(0);
					buffer = buffer.slice(4);
					mylog(`Read length token ${expectedLength}`);
				}
				if (buffer.length < expectedLength) {
					return;
				}
				const jsonString = buffer.slice(0, expectedLength).toString('utf-8');
				mylog(`Read request ${jsonString}`);
				buffer = buffer.slice(expectedLength);
				expectedLength = -1;
				let requestJson, responseJson;
				try {
					requestJson = JSON.parse(jsonString);
				} catch (error) {
					const msg = error instanceof Error ? error.toString() : "Unknown error";
					mylog('Error parsing JSON:' + msg);
					socket.write(packJsonResponse({'error': msg}));
					continue;
				}
				try {
					responseJson = handleRequest(requestJson);
				} catch (error) {
					const msg = error instanceof Error ? error.toString() : "Unknown error";
					mylog('Error handling request:' + msg);
					socket.write(packJsonResponse({'error': msg}));
					continue;
				}
				mylog('Computed response: ' + JSON.stringify(responseJson));
				socket.write(packJsonResponse(responseJson));
			}
		});
		socket.on('end', () => {
			mylog('Client disconnected');
		});
	});
	bridgeServer = server;
	bridgeSocketPath = getBridgeSocketPath(process.pid);
	cleanupBridgeSocket();
	server.listen(bridgeSocketPath, () => {
		if (process.platform !== 'win32' && bridgeSocketPath) {
			try {
				chmodSync(bridgeSocketPath, 0o600);
			} catch {
				// Best effort permission hardening.
			}
		}
		mylog(`Server listening on ${bridgeSocketPath}`);
	});
	context.subscriptions.push({
		dispose: () => deactivate(),
	});
}

export function deactivate() {
	mylog("deactivate");
	if (bridgeServer) {
		bridgeServer.close();
		bridgeServer = undefined;
	}
	cleanupBridgeSocket();
	bridgeSocketPath = undefined;
}
