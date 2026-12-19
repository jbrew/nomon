export var space_char = ' ';
export var mybad_char = '@';
export var break_chars = ['.', ',', '?', '!'];
export var back_char = '#';
export var clear_char = '$';

export var key_chars = ['@', 'e', 't', 'a', 'o', 'i', 'n', 's', 'r', 'h', 'd', 'l', 'u', 'c', 'm', 'f', 'y', 'w', 'g',
    'p', 'b', 'v', 'k', 'x', 'q', 'j', 'z', '#', '.', ',', '!', '?', '\'', ' ', '$'];
export var main_chars = ['e', 't', 'a', 'o', 'i', 'n', 's', 'r', 'h', 'd', 'l', 'u', 'c', 'm', 'f', 'y', 'w', 'g',
    'p', 'b', 'v', 'k', 'x', 'q', 'j', 'z'];

export var emoji_main_chars =   [`😀`,`😃`,`😄`,`😁`,`😆`,`😅`,`🤣`,`😂`,
                                `🙂`,`🙃`,`😕`,`😊`,`😇`,`😍`,`😟`,`🙁`,
                                `😘`,`😗`,`🤖`,`😚`,`😙`,`😋`,`😛`,`😜`,
                                `😝`,`🤑`,`🤗`,`🤔`,`🤐`,`🤩`,`😮`,`😯`,
                                `😐`,`😑`,`😶`,`😏`,`😒`,`🙄`,`😬`,`😳`,
                                `🤥`,`😌`,`🥺`,`😪`,`🤤`,`😴`,`😷`,`🤒`,
                                `🤕`,`🤢`,`🤧`,`😵`,`😦`,`😢`,`😱`,`😣`,
                                `🤠`,`😎`,`🤓`,`😖`,`😤`,`🥶`];

export var emoji_target_layout = [  ['@',`😀`,`😃`,`😄`,`😁`,`😆`,`😅`,`🤣`],
                                    [`🙂`,`🙃`,`😕`,`😊`,`😇`,`😍`,`😟`,`🙁`],
                                    [`😘`,`😗`,`🤖`,`😚`,`😙`,`😋`,`😛`,`😜`],
                                    [`😝`,`🤑`,`🤗`,`🤔`,`🤐`,`🤩`,`😮`,`😯`],
                                    [`😐`,`😑`,`😶`,`😏`,`😒`,`🙄`,`😬`,`😳`],
                                    [`🤥`,`😌`,`🥺`,`😪`,`🤤`,`😴`,`😷`,`🤒`],
                                    [`🤕`,`🤢`,`🤧`,`😵`,`😦`,`😢`,`😱`,`😣`],
                                    ['#',`🤠`,`😎`,`🤓`,`😖`,`😤`,`🥶`,`😂`]];

// convert emojis to unicode for server
var conversion_dict = {};
var letter_index = 0;
var num_index = 0;
for (var index in emoji_main_chars){
    var emoji_char = emoji_main_chars[index];

    conversion_dict[emoji_char] = num_index.toString().concat(main_chars[letter_index]);

    letter_index += 1;
    if (letter_index >= 26){
        letter_index = 0;
        num_index += 1;
    }
}
export var emoji_conversion_dict = conversion_dict;

export const maxWords = 7;
export function predictionCount(raw) {
    const count = Number(raw);
    return Number.isInteger(count) && count >= 1 && count <= maxWords ? count : maxWords;
}

// Keep the frequency-ordered letter grid fixed even for a single prediction.
const closest_square = 7;
var order_array = [];

var order_num = "";
for (var row_num = 0; row_num < closest_square + 1; row_num++){
    var order_array_row = [];
    for (var col_num = 0; col_num < closest_square; col_num++){
        order_array_row.push(order_num);
    }
    order_array.push(order_array_row);
}
var row_index = 1;
var col_index = 0;
for (order_num in key_chars){
    order_array[row_index][col_index] = key_chars[order_num];
    if (row_index === closest_square){
        row_index = 2 + col_index;
        col_index = closest_square - 1;
    }
    else if (col_index === 0){
        col_index = row_index;
        row_index = 1;
    }
    else{
        row_index += 1;
        col_index -= 1;
    }
}

export function textLayout(count) {
    return [Array(count).fill(''), ...order_array.slice(1)];
}

export var pause_length = 1000;


// ### Language model ###
// # probability threshold for inclusion of word in the display
export var prob_thres = 0.008;
// # undo prior prob
export var undo_prob = 1.0 / 40;
// # back prior prob
export var back_prob = 1.0 / 40;
// # remaining, non-special probability
export var rem_prob = 1.0 - undo_prob - back_prob;